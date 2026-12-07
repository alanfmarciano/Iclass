// Início do aluno leva ao lugar certo (fase 4, A3; UXA-11, G3-S2 do desenho), no celular:
// - "Continuar aprendendo" abre a unidade em andamento (a do "Continue de onde parou", o
//   continueItem do painel); antes ia para a lista de módulos;
// - cada cartão de "Meus módulos" abre a lista de Módulos já no módulo (#modulo-<id>), com
//   o cartão à vista e o foco no título; abrir uma unidade e usar o voltar do navegador
//   volta ao mesmo módulo; axe sem violação na lista, no tema claro e no escuro.
// Não grava nada além do registro de acesso às unidades abertas (o mesmo de qualquer
// leitura): nenhum arquivo é anexado à semente.
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes } = require('./support/acessibilidade');

const MOBILE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
// O último módulo da semente (FUTEC, FECOP, IRCOM): o que fica mais longe do topo da lista.
const MODULO = 'IRCOM';
const TITULO_MODULO = /^IRCOM — /;

test.beforeEach(async ({ request }) => {
    await request.post('/api/test/seed');
});

// Login pelo formulário: o acesso rápido refaz a semente.
async function entrarComoAluno(browser) {
    const context = await browser.newContext(MOBILE);
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByLabel('E-mail ou matrícula').fill('aluno@teste.local');
    await page.getByLabel('Senha', { exact: true }).fill('teste');
    await page.getByRole('button', { name: 'Entrar como aluno' }).click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
    return { context, page };
}

// Abre a Início e devolve o painel que ela recebeu (GET /api/student/dashboard).
async function abrirInicio(page) {
    const [resposta] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/student/dashboard') && r.ok()),
        page.goto('/aluno'),
    ]);
    const painel = await resposta.json();
    await expect(page.getByRole('button', { name: 'Continuar aprendendo' })).toBeVisible({ timeout: 15000 });
    return painel;
}

async function semRolagemLateral(page) {
    const medida = await page.evaluate(() => {
        const main = document.querySelector('main');
        return {
            doc: { scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth },
            main: main ? { scroll: main.scrollWidth, client: main.clientWidth } : null,
        };
    });
    expect(medida.doc.scroll, JSON.stringify(medida)).toBeLessThanOrEqual(medida.doc.client);
    expect(medida.main.scroll, JSON.stringify(medida)).toBeLessThanOrEqual(medida.main.client);
}

test('[UC-LEITOR-201] Início no celular: "Continuar aprendendo" abre a unidade em andamento e o cartão do módulo abre a lista já nele', async ({ browser }) => {
    test.setTimeout(120000);
    const { context, page } = await entrarComoAluno(browser);
    try {
        // "Continuar aprendendo": a unidade em andamento, pelo endereço do leitor.
        const painel = await abrirInicio(page);
        const chave = painel.continueItem && painel.continueItem.key;
        expect(chave, JSON.stringify(painel.continueItem)).toBeTruthy();
        await page.getByRole('button', { name: 'Continuar aprendendo' }).click();
        await expect(page).toHaveURL(new RegExp(`/aluno/modulos\\?unidade=${chave}$`));
        await expect(page.getByRole('button', { name: 'Voltar aos módulos' })).toBeVisible({ timeout: 15000 });
        await expect(page.locator('article.prose-iclass')).toBeVisible();

        // Cartão do módulo: a lista já no módulo, à vista e com o foco no título.
        const outroPainel = await abrirInicio(page);
        expect(outroPainel.modules.map((modulo) => modulo.id)).toContain(MODULO);
        await page.getByRole('heading', { level: 3, name: TITULO_MODULO }).click();
        await expect(page).toHaveURL(new RegExp(`/aluno/modulos#modulo-${MODULO}$`));
        const titulo = page.locator(`#modulo-${MODULO}`).getByRole('heading', { level: 2, name: TITULO_MODULO });
        await expect(titulo).toBeFocused({ timeout: 15000 });
        await expect(titulo).toBeInViewport();
        await semRolagemLateral(page);

        // Abrir uma unidade do módulo tira o # do endereço; o voltar do navegador volta ao módulo.
        await page.locator(`#modulo-${MODULO}`).getByRole('button', { name: /Planejamento de Instalação/ }).click();
        await expect(page).toHaveURL(new RegExp(`/aluno/modulos\\?unidade=Apostila_${MODULO}_1$`));
        await expect(page.locator('article.prose-iclass')).toBeVisible({ timeout: 15000 });
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`/aluno/modulos#modulo-${MODULO}$`));
        await expect(titulo).toBeFocused({ timeout: 15000 });
        await expect(titulo).toBeInViewport();

        // Acessibilidade da lista com o título focado (helper único do axe, AG23a).
        for (const resultado of await auditarTemas(page, 'Módulos #modulo 375 px')) {
            esperarSemViolacoes(resultado);
        }
    } finally {
        await context.close();
    }
});
