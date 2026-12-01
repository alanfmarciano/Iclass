// Fórmulas e avisos da apostila no leitor do aluno (fase 4, AG7; G3-S6 do desenho:
// CRIT-10). O professor grava pela rota do Editor uma apostila com fórmulas ($...$ e
// $$...$$), preços em reais, referências de planilha (entre crases e fora delas), uma fórmula que o
// conversor não entende e os cinco avisos > [!NOTE], e o aluno num celular de 375 px abre
// a unidade:
// - as fórmulas saem em MathML que o navegador desenha (a fração tem altura de verdade);
//   'R$ 10' e '$A$1' continuam texto; a fórmula não entendida sai como o LaTeX escrito;
// - a fórmula em destaque larga rola dentro dela: nem a página nem o <main> rolam para o
//   lado;
// - os avisos têm o título em português e a cor do título passa de 4,5:1 sobre o fundo
//   do aviso no tema claro e no escuro; o axe não acha violação no texto da apostila;
// - a folha de impressão (Imprimir ou salvar em PDF) também mostra a fórmula e o aviso.
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes, descreverResultado } = require('./support/acessibilidade');

const COURSE = 'curso_legacy_01';
const UNIT = 'Apostila_FECOP_5';
const MOBILE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
const LARGA = Array.from({ length: 24 }, (_, i) => `a_{${i + 1}} x^{${i + 1}}`).join(' + ');

const APOSTILA = [
    '# Fórmulas na apostila',
    '',
    'A área do círculo é $A = \\pi r^2$ e a média é $\\bar{x} = \\frac{1}{n} \\sum_{i=1}^{n} x_i$.',
    '',
    'O cabo custa R$ 10 e o conector R$20,00; a célula fixa é `$A$1`.',
    '',
    'Na célula D2, digite =$B2*C2 para ter o valor em R$.',
    '',
    'Use $SOMA(B2:B5) = R$ no fim; o custo $US 10 * 5,2 = R$ hoje.',
    '',
    'O resistor de $4,7 kΩ$ fica na rede de $60 Hz$.',
    '',
    '$$',
    '\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
    '$$',
    '',
    '$$',
    LARGA,
    '$$',
    '',
    'Matriz: $\\begin{matrix} 1 & 0 \\end{matrix}$.',
    '',
    '> [!NOTE]',
    '> Leia a seção inteira antes da prática.',
    '',
    '> [!TIP]',
    '> Use o atalho Ctrl+S.',
    '',
    '> [!IMPORTANT]',
    '> Traga o caderno.',
    '',
    '> [!WARNING]',
    '> Desligue a bancada antes de mexer nos fios.',
    '',
    '> [!CAUTION]',
    '> Tensão perigosa.',
    '',
].join('\n');

async function professorToken(request) {
    const res = await request.post('/api/session/admin-login', { data: { email: 'professor@teste.local', password: 'teste' } });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).sessionToken;
}

async function gravarApostila(request) {
    const token = await professorToken(request);
    const res = await request.put(`/api/admin/material/${UNIT}`, {
        headers: { 'x-admin-session': token },
        data: { markdownText: APOSTILA, courseId: COURSE, scope: 'course' },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
}

// Login pelo formulário: o acesso rápido refaz a semente.
async function entrarComoAluno(browser, options = MOBILE) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByLabel('E-mail ou matrícula').fill('aluno@teste.local');
    await page.getByLabel('Senha', { exact: true }).fill('teste');
    await page.getByRole('button', { name: 'Entrar como aluno' }).click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
    return { context, page };
}

// Cor do título de cada aviso sobre o fundo do aviso (composto com o fundo do cartão).
async function contrasteDosAvisos(page) {
    return page.evaluate(() => {
        const rgba = value => (value.match(/[\d.]+/g) || []).map(Number);
        const lum = ([r, g, b]) => {
            const c = [r, g, b].map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
            return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        };
        const ratio = (a, b) => {
            const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
            return (x + 0.05) / (y + 0.05);
        };
        // Fundo opaco do primeiro ancestral com cor de fundo sem transparência.
        const opaco = (el) => {
            for (let node = el; node; node = node.parentElement) {
                const cor = rgba(getComputedStyle(node).backgroundColor);
                if (cor.length === 3 || (cor.length === 4 && cor[3] === 1)) return cor.slice(0, 3);
            }
            return [255, 255, 255];
        };
        return Array.from(document.querySelectorAll('article [role="note"]')).map((box) => {
            const fundoCaixa = rgba(getComputedStyle(box).backgroundColor);
            const base = opaco(box.parentElement);
            const alfa = fundoCaixa.length === 4 ? fundoCaixa[3] : 1;
            const fundo = base.map((v, i) => alfa * fundoCaixa[i] + (1 - alfa) * v);
            const titulo = box.querySelector('.aviso-titulo');
            const cor = rgba(getComputedStyle(titulo).color).slice(0, 3);
            const texto = rgba(getComputedStyle(box.querySelector('blockquote p')).color).slice(0, 3);
            return {
                classe: box.className,
                titulo: titulo.textContent,
                razaoTitulo: Math.round(ratio(cor, fundo) * 100) / 100,
                razaoTexto: Math.round(ratio(texto, fundo) * 100) / 100,
                temFundo: alfa > 0 && alfa < 1,
            };
        });
    });
}

test.beforeEach(async ({ request }) => {
    await request.post('/api/test/seed');
});

test('[UC-CONTEUDO-004] fórmulas em MathML e avisos em português no celular, sem rolar para o lado, com contraste e axe nos dois temas', async ({ browser, request }) => {
    test.setTimeout(120000);
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser);
    try {
        await page.goto(`/aluno/modulos?unidade=${UNIT}`);
        const article = page.locator('article.prose-iclass');
        await expect(article.locator('h1')).toHaveText('Fórmulas na apostila', { timeout: 15000 });

        // 4 fórmulas no texto (2 com unidade de medida) + 2 em destaque; o navegador desenha
        // MathML (a fração da fórmula de Bhaskara é mais alta que uma linha de texto).
        await expect(article.locator('math')).toHaveCount(6);
        await expect(article.locator('math[display="block"]')).toHaveCount(2);
        const medidas = await page.evaluate(() => {
            const frac = document.querySelector('article math[display="block"] mfrac');
            const linha = parseFloat(getComputedStyle(document.querySelector('article p')).lineHeight);
            return { fracAltura: frac.getBoundingClientRect().height, linha, mathDisplay: getComputedStyle(frac.closest('math')).display };
        });
        expect(medidas.mathDisplay, JSON.stringify(medidas)).toBe('block math');
        expect(medidas.fracAltura, JSON.stringify(medidas)).toBeGreaterThan(medidas.linha * 0.9);

        // R$ e a célula $A$1 continuam texto; a fórmula não entendida sai como o LaTeX.
        await expect(article.locator('p', { hasText: 'O cabo custa' })).toHaveText('O cabo custa R$ 10 e o conector R$20,00; a célula fixa é $A$1.');
        // A planilha fora de crases terminada em 'R$' também (rodada de ajuste 2 do AG7).
        await expect(article.locator('p', { hasText: 'Na célula D2' })).toHaveText('Na célula D2, digite =$B2*C2 para ter o valor em R$.');
        // Função de planilha e '$US' terminados em 'R$' também; a unidade de medida com
        // maiúscula ('kΩ', 'Hz') continua fórmula (rodada de ajuste 2 do AGpend).
        const planilha = article.locator('p', { hasText: 'Use $SOMA' });
        await expect(planilha).toHaveText('Use $SOMA(B2:B5) = R$ no fim; o custo $US 10 * 5,2 = R$ hoje.');
        await expect(planilha.locator('math, em')).toHaveCount(0);
        await expect(article.locator('p', { hasText: 'O resistor de' }).locator('math')).toHaveCount(2);
        await expect(article.locator('code.formula')).toHaveText('\\begin{matrix} 1 & 0 \\end{matrix}');

        // A fórmula larga rola dentro dela; a página e o <main> não rolam para o lado.
        const larguras = await page.evaluate(() => {
            const main = document.querySelector('main');
            const larga = document.querySelectorAll('article math[display="block"]')[1];
            return {
                doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
                main: [main.scrollWidth, main.clientWidth],
                formula: [larga.scrollWidth, larga.clientWidth],
            };
        });
        expect(larguras.doc[0], JSON.stringify(larguras)).toBeLessThanOrEqual(larguras.doc[1]);
        expect(larguras.main[0], JSON.stringify(larguras)).toBeLessThanOrEqual(larguras.main[1]);
        expect(larguras.formula[0], JSON.stringify(larguras)).toBeGreaterThan(larguras.formula[1]);
        // Quem usa o teclado também rola a fórmula larga: ela entra no Tab, com o anel de foco.
        const larga = article.locator('math[display="block"]').nth(1);
        await expect(larga).toHaveAttribute('tabindex', '0');
        await larga.focus();
        await expect(larga).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => larga.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);

        // Os cinco avisos, com o título em português e o nome de papel "note".
        await expect(article.getByRole('note')).toHaveCount(5);
        await expect(article.locator('.aviso-titulo')).toHaveText(['Nota', 'Dica', 'Importante', 'Atenção', 'Cuidado']);
        await expect(article.getByRole('note').nth(3)).toContainText('Atenção Desligue a bancada antes de mexer nos fios.');
        await expect(article).not.toContainText('[!');

        for (const resultado of await auditarTemas(page, 'Fórmulas e avisos da apostila a 375 px', { incluir: ['article.prose-iclass'] })) {
            esperarSemViolacoes(resultado);
            expect(resultado.contraste.medidos, descreverResultado(resultado)).toBeGreaterThan(0);
        }
        for (const tema of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: tema });
            await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
            const avisos = await contrasteDosAvisos(page);
            expect(avisos.map(aviso => aviso.classe)).toEqual(['aviso-nota', 'aviso-dica', 'aviso-importante', 'aviso-atencao', 'aviso-cuidado']);
            for (const aviso of avisos) {
                expect(aviso.temFundo, `${aviso.classe} no tema ${tema}`).toBe(true);
                expect(aviso.razaoTitulo, `${aviso.classe} no tema ${tema}: ${JSON.stringify(aviso)}`).toBeGreaterThanOrEqual(4.5);
                expect(aviso.razaoTexto, `${aviso.classe} no tema ${tema}: ${JSON.stringify(aviso)}`).toBeGreaterThanOrEqual(4.5);
            }
        }
    } finally {
        await context.close();
    }
});

test('[UC-CONTEUDO-004] a folha de impressão mostra a fórmula em MathML e o aviso com o título', async ({ browser, request }) => {
    test.setTimeout(90000);
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser, { viewport: { width: 1280, height: 900 } });
    try {
        await page.goto(`/aluno/modulos?unidade=${UNIT}`);
        await expect(page.locator('article.prose-iclass h1')).toHaveText('Fórmulas na apostila', { timeout: 15000 });
        await page.evaluate(() => { window.print = () => { window.__impresso = true; }; });
        await page.getByRole('button', { name: /Imprimir ou salvar em PDF/ }).click();
        const folha = page.locator('.folha-impressao');
        await expect(folha.locator('math')).toHaveCount(6, { timeout: 10000 });
        await expect(folha.locator('.aviso-titulo')).toHaveText(['Nota', 'Dica', 'Importante', 'Atenção', 'Cuidado']);
        await page.emulateMedia({ media: 'print' });
        const pdf = await page.pdf({ format: 'A4' });
        expect(pdf.length).toBeGreaterThan(1000);
    } finally {
        await context.close();
    }
});
