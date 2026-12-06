// Fonte em rem (fase 4, F2b; ACS-09, contrato C-MODOS do G2), revisão. Com o rótulo da barra
// de baixo do Lumen no piso de 0,75rem (antes 8 px), a primeira versão quebrava palavras no meio
// no celular ("Dashboar d", "Matrícula s" a 360, 375 e 390 px; "Biblioteca" a 360 px no aluno).
// Aqui a medida é a do navegador: nenhuma palavra dos atalhos quebra no meio nem fica cortada,
// de 320 a 414 px, com a fonte da raiz em 100% e em 125% (a escala "maior" do aluno, A12), no
// painel (dentro de uma turma, que é o uso normal, e sem turma) e na área do aluno. Quando a
// barra fica estreita (menos de 21,5rem por dentro), o 4º atalho vai para o menu completo. E o anel de
// /materiais, que tinha o número em 14 unidades do SVG (14 px fixos), cresce com a fonte.
const { test, expect } = require('@playwright/test');

test.describe.configure({ mode: 'serial' });

let token = '';
const definirVisual = (request, interfacePreset) => request.post('/api/branding', { headers: { 'x-admin-session': token }, data: { interfacePreset } });

test.beforeAll(async ({ request }) => {
    await request.post('/api/test/seed');
    const login = await request.post('/api/session/admin-login', { data: { email: 'admin@teste.local', password: 'teste' } });
    token = (await login.json()).sessionToken;
});

test.afterAll(async ({ request }) => {
    await definirVisual(request, 'premium');
});

// quem: 'Aluno', 'Professor', 'Administrador' (dentro da turma 1DES, o menu do dia a dia:
// Dashboard, Endereço da sala, Matrículas...) ou 'Administrador sem turma' (o menu da escola:
// Acesso Cursos, Cursos e turmas, Alunos, Cadastros encerrados...).
async function entrar(page, quem) {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: quem.replace(' sem turma', ''), exact: true }).first().click();
    if (quem === 'Aluno') {
        await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
        await expect(page.getByRole('link', { name: 'Início', exact: true }).first()).toBeVisible({ timeout: 15000 });
        return;
    }
    const escolha = page.getByRole('heading', { name: 'Selecione o curso e a turma' });
    const dashboard = page.getByRole('link', { name: 'Dashboard', exact: true }).first();
    await expect(escolha.or(dashboard)).toBeVisible({ timeout: 15000 });
    if (quem.endsWith('sem turma')) {
        await expect(escolha).toBeVisible();
        return;
    }
    if (await escolha.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma 1DES/ }).first().click();
    }
    await expect(dashboard).toBeVisible({ timeout: 15000 });
}

// Para cada atalho da barra de baixo: o texto, as palavras que ocupam mais de uma linha e se
// o rótulo ficou cortado (mais linhas que o line-clamp ou palavra mais larga que a coluna).
function medirBarra(page) {
    return page.evaluate(() => [...document.querySelectorAll('.lumen-bottom-nav a, .lumen-bottom-nav button')].filter((item) => item.getClientRects().length > 0).map((item) => {
        const rotulo = item.querySelector(':scope > span:not(.sr-only)');
        const no = rotulo && rotulo.firstChild;
        if (!no || no.nodeType !== Node.TEXT_NODE) return { texto: '?', quebradas: [], cortado: true };
        const texto = no.textContent;
        const quebradas = [];
        for (const m of texto.matchAll(/\S+/g)) {
            const faixa = document.createRange();
            faixa.setStart(no, m.index);
            faixa.setEnd(no, m.index + m[0].length);
            const linhas = new Set([...faixa.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
            if (linhas.size > 1) quebradas.push(m[0]);
        }
        const cortado = rotulo.scrollHeight > rotulo.clientHeight + 1 || rotulo.scrollWidth > rotulo.clientWidth + 1;
        return { texto, quebradas, cortado };
    }));
}

for (const quem of ['Administrador', 'Administrador sem turma', 'Professor', 'Aluno']) {
    test(`[UC-CONTRASTE-015] Lumen no celular: os atalhos da barra de baixo não quebram palavra no meio (${quem})`, async ({ browser, request }) => {
        test.setTimeout(120000);
        expect((await definirVisual(request, 'lumen')).ok()).toBe(true);
        for (const largura of [320, 360, 375, 390, 414]) {
            const contexto = await browser.newContext({ viewport: { width: largura, height: 760 }, isMobile: true, hasTouch: true, locale: 'pt-BR' });
            try {
                const page = await contexto.newPage();
                await entrar(page, quem);
                const barra = page.locator('.lumen-bottom-nav');
                await expect(barra).toBeVisible({ timeout: 15000 });
                await expect(barra.locator('a').first()).toBeVisible();
                const sobra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
                expect(sobra, `${quem} a ${largura} px: rolagem lateral`).toBeLessThanOrEqual(0);
                // 125%: só de 360 px para cima (a 320 px "Dashboard" em 15 px não cabe nem em 4 colunas).
                for (const escala of largura >= 360 ? [100, 125] : [100]) {
                    await page.evaluate((valor) => { document.documentElement.style.fontSize = `${valor}%`; }, escala);
                    await page.waitForFunction((px) => parseFloat(getComputedStyle(document.documentElement).fontSize) === px, 16 * escala / 100);
                    const itens = await medirBarra(page);
                    const onde = `${quem} a ${largura} px, fonte ${escala}%: ${JSON.stringify(itens)}`;
                    // Largura por dentro (sem borda e padding), que é o que o @container mede.
                    const dentro = await barra.evaluate((el) => { const cs = getComputedStyle(el); return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); });
                    const estreita = dentro <= 21.5 * 16 * escala / 100;
                    if (escala === 100) expect(estreita, `${onde}: barra estreita só abaixo de 375 px`).toBe(largura < 375);
                    // Barra estreita: 3 atalhos + Mais; larga: 4 + Mais (todas as contas aqui têm 4 ou mais).
                    expect(itens.length, onde).toBe(estreita ? 4 : 5);
                    expect(itens.at(-1).texto, onde).toBe('Mais');
                    expect(itens.flatMap((item) => item.quebradas), onde).toEqual([]);
                    expect(itens.filter((item) => item.cortado).map((item) => item.texto), onde).toEqual([]);
                    // A letra é a do piso (0,75rem), não os 8 px de antes.
                    const tamanho = await barra.locator('a > span:not(.sr-only)').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
                    expect(tamanho, onde).toBe(12 * escala / 100);
                }
            } finally {
                await contexto.close();
            }
        }
    });
}

test('[UC-CONTRASTE-015] /materiais: o número do anel cresce junto com a fonte', async ({ browser, request }) => {
    expect((await definirVisual(request, 'premium')).ok()).toBe(true);
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR' });
    try {
        const page = await contexto.newPage();
        await entrar(page, 'Administrador');
        await page.goto('/materiais');
        const anel = page.getByRole('img', { name: /% liberado$/ }).first();
        await expect(anel).toBeVisible({ timeout: 15000 });
        const medir = () => anel.evaluate((el) => {
            const numero = el.querySelector('span');
            return { anel: el.offsetWidth, numero: parseFloat(getComputedStyle(numero).fontSize), texto: numero.textContent };
        });
        const normal = await medir();
        expect(normal.texto).toMatch(/^\d+%$/);
        expect(normal).toMatchObject({ anel: 60, numero: 14 });
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        const dobro = await medir();
        expect(dobro).toMatchObject({ anel: 120, numero: 28 });
    } finally {
        await contexto.close();
    }
});
