// Painel sem rolagem de lado no tablet e no notebook (fase 4, B4 = G4-S2; UXI-06, decisões D7,
// D8 e D9 do G4). Antes:
// - a 1024, 1280 e 1366 px, a coluna "Próximos 7 dias" do Dashboard passava da tela: o <main>
//   rolava 456, 208 e 122 px de lado e o "Calendário" ficava cortado (as grades "1.35fr 1fr"
//   cresciam até caber o título mais comprido da agenda, que não quebra a linha); no visual
//   Lumen, 210 px a 1024;
// - o menu lateral ficava fixo a partir de 768 px: no tablet sobravam 496 px para a página
//   (Avisos rolava de lado) e o topo levava o "Sair" espremido no canto.
// Agora o menu fica fixo só a partir de 1024 px (abaixo, é a gaveta do botão Menu), as grades do
// Dashboard e da faixa "Agora" usam minmax(0, …) e, abaixo de 1024 px, o "Sair" fica no menu da
// conta (avatar). A Chamada e o Monitor só são medidos aqui (o ajuste deles no tablet, nome
// inteiro na Chamada e Monitor enxuto, é de outra etapa).
const { test, expect } = require('@playwright/test');

test.describe.configure({ mode: 'serial' });

const LARGURAS = [768, 1024, 1280, 1366];
const TELAS = [
    { rota: '/', h1: 'Dashboard' },
    { rota: '/chamada', h1: 'Chamada' },
    { rota: '/monitor', h1: 'Monitor Online' },
    // "Alunos da turma" é o nome do menu (B2); o h1 da tela fica "Alunos" até a ficha única.
    { rota: '/alunos', h1: /^Alunos( da turma)?$/ },
];

let token = '';
const definirVisual = (request, interfacePreset) => request.post('/api/branding', { headers: { 'x-admin-session': token }, data: { interfacePreset } });

test.beforeAll(async ({ request }) => {
    await request.post('/api/test/seed');
    const login = await request.post('/api/session/admin-login', { data: { email: 'admin@teste.local', password: 'teste' } });
    token = (await login.json()).sessionToken;
    expect((await definirVisual(request, 'premium')).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
    await definirVisual(request, 'premium');
});

// Administrador dentro da turma 1DES (o uso normal do painel).
async function entrar(page) {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Administrador', exact: true }).first().click();
    const escolha = page.getByRole('heading', { name: 'Escolher curso e turma' });
    const dashboard = page.getByRole('heading', { name: 'Dashboard', level: 1 });
    await expect(escolha.or(dashboard)).toBeVisible({ timeout: 15000 });
    if (await escolha.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma 1DES/ }).first().click();
    }
    await expect(dashboard).toBeVisible({ timeout: 15000 });
}

// Abre a tela e espera os dados chegarem (sem "Carregando..." nem blocos de espera), para a
// medida ser a da tela pronta. No Dashboard, espera também a agenda dos próximos 7 dias, que é
// a coluna que passava da tela.
async function abrir(page, { rota, h1 }) {
    await page.goto(rota);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: h1, level: 1 })).toBeVisible({ timeout: 15000 });
    if (rota === '/') await expect(page.getByRole('region', { name: 'Precisa de você' }).getByText(/agendado nesta semana$/)).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#conteudo .animate-pulse.bg-surface-2')).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator('#conteudo').getByText('Carregando...', { exact: true })).toHaveCount(0, { timeout: 15000 });
}

// Quanto o documento, o <main> e o topo passam da largura deles (0 ou menos: cabe).
const sobras = (page) => page.evaluate(() => {
    const main = document.getElementById('conteudo');
    const topo = document.querySelector('header');
    return {
        documento: document.documentElement.scrollWidth - window.innerWidth,
        main: main.scrollWidth - main.clientWidth,
        topo: topo ? topo.scrollWidth - topo.clientWidth : 0,
    };
});

// O menu lateral: fixo e usável, ou a gaveta fechada (fora da tela e inerte).
const estadoDoMenu = (page) => page.evaluate(() => {
    const menu = document.getElementById('menu-principal');
    const caixa = menu.getBoundingClientRect();
    return { inerte: menu.hasAttribute('inert'), aVista: caixa.width > 0 && caixa.left >= 0 && caixa.right > 0 };
});

// Títulos da fila "Precisa de você" e os cortados com "..." (o texto passa da largura da
// linha). Em duas colunas a 1024 px, com o menu fixo ao lado, a fila ficava com uns 390 px e
// cortava os títulos ("Chamada de hoje não la…"); as duas colunas ficam a partir de 1280 px.
const titulosDaFila = (page) => page.evaluate(() => {
    const titulos = [...document.querySelectorAll('section[aria-label="Precisa de você"] button[aria-label*=" — abrir "]')]
        .map((botao) => botao.querySelector('span.min-w-0 > span')).filter(Boolean);
    return { total: titulos.length, cortados: titulos.filter((titulo) => titulo.scrollWidth > titulo.clientWidth).map((titulo) => titulo.textContent) };
});

// A borda direita de um elemento cabe na área visível do <main> (sem rolar de lado).
const cabeNoMain = (locator) => locator.evaluate((el) => {
    const main = document.getElementById('conteudo');
    const limite = main.getBoundingClientRect().left + main.clientWidth;
    return Math.round(el.getBoundingClientRect().right) <= Math.ceil(limite);
});

test('[UC-LAYOUT-005] Dashboard, Chamada, Monitor e Alunos sem rolagem de lado a 768, 1024, 1280 e 1366 px; menu fixo só a partir de 1024 px (UXI-06)', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        for (const largura of LARGURAS) {
            await page.setViewportSize({ width: largura, height: 900 });
            for (const tela of TELAS) {
                await abrir(page, tela);
                const medida = await sobras(page);
                expect(medida.documento, `${tela.rota} a ${largura} px: documento`).toBeLessThanOrEqual(0);
                expect(medida.main, `${tela.rota} a ${largura} px: <main>`).toBeLessThanOrEqual(0);
                expect(medida.topo, `${tela.rota} a ${largura} px: topo`).toBeLessThanOrEqual(0);
            }
            // O "Calendário" da agenda (a coluna da direita a partir de 1024 px) cabe no <main>.
            await abrir(page, TELAS[0]);
            const agenda = page.getByRole('region', { name: 'Precisa de você' });
            await expect(agenda.getByText('Próximos 7 dias')).toBeVisible();
            expect(await cabeNoMain(agenda.getByRole('button', { name: 'Calendário', exact: true })), `"Calendário" a ${largura} px`).toBe(true);
            // A semente sempre deixa pendências na fila (provas e entregas para corrigir).
            const fila = await titulosDaFila(page);
            expect(fila.total, `itens da fila a ${largura} px`).toBeGreaterThan(0);
            expect(fila.cortados, `títulos da fila cortados a ${largura} px`).toEqual([]);
            // Menu: gaveta fechada a 768 px (botão Menu à vista); fixo a partir de 1024 px.
            const botaoMenu = page.getByRole('button', { name: 'Menu', exact: true });
            if (largura < 1024) {
                expect(await estadoDoMenu(page), `menu a ${largura} px`).toEqual({ inerte: true, aVista: false });
                await expect(botaoMenu).toBeVisible();
            } else {
                expect(await estadoDoMenu(page), `menu a ${largura} px`).toEqual({ inerte: false, aVista: true });
                await expect(botaoMenu).toBeHidden();
            }
        }
        // A 768 px o menu abre como gaveta, por cima da página, e leva à tela escolhida.
        await page.setViewportSize({ width: 768, height: 900 });
        await abrir(page, TELAS[0]);
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
        await expect.poll(() => estadoDoMenu(page)).toEqual({ inerte: false, aVista: true });
        await page.locator('#menu-principal').getByRole('link', { name: 'Chamada', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Chamada', level: 1 })).toBeVisible({ timeout: 15000 });
        await expect.poll(() => estadoDoMenu(page)).toEqual({ inerte: true, aVista: false });
    } finally {
        await contexto.close();
    }
});

test('[UC-LAYOUT-005] visual Lumen: o Dashboard também não rola de lado a 768, 1024, 1280 e 1366 px', async ({ browser, request }) => {
    expect((await definirVisual(request, 'lumen')).ok()).toBe(true);
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        for (const largura of LARGURAS) {
            await page.setViewportSize({ width: largura, height: 900 });
            await abrir(page, TELAS[0]);
            const medida = await sobras(page);
            expect(medida.documento, `Lumen a ${largura} px: documento`).toBeLessThanOrEqual(0);
            expect(medida.main, `Lumen a ${largura} px: <main>`).toBeLessThanOrEqual(0);
            const agenda = page.getByRole('region', { name: 'Precisa de você' });
            expect(await cabeNoMain(agenda.getByRole('button', { name: 'Calendário', exact: true })), `Lumen: "Calendário" a ${largura} px`).toBe(true);
            expect((await titulosDaFila(page)).cortados, `Lumen: títulos da fila cortados a ${largura} px`).toEqual([]);
        }
    } finally {
        await contexto.close();
        await definirVisual(request, 'premium');
    }
});

test('[UC-LAYOUT-006] a 768 px o topo cabe e o "Sair" fica no menu da conta, pelo teclado; a partir de 1024 px o "Sair" de ícone volta ao topo (UXI-06)', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 768, height: 900 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        const sairDoTopo = page.getByRole('banner').getByRole('button', { name: 'Sair', exact: true });
        const conta = page.getByRole('button', { name: /^Menu da conta/ });
        const sairDaConta = page.getByRole('menuitem', { name: 'Sair' });
        await expect(sairDoTopo).toBeHidden();
        expect((await sobras(page)).topo).toBeLessThanOrEqual(0);
        await expect(conta).toBeInViewport({ ratio: 1 });
        // Pelo teclado: Enter no avatar abre o menu da conta; Esc fecha e volta ao avatar.
        await conta.focus();
        await page.keyboard.press('Enter');
        await expect(conta).toHaveAttribute('aria-expanded', 'true');
        await expect(sairDaConta).toBeVisible();
        await expect(sairDaConta).toBeInViewport({ ratio: 1 });
        await page.keyboard.press('Escape');
        await expect(sairDaConta).toBeHidden();
        await expect(conta).toBeFocused();

        // A 1024 px (menu fixo ao lado) o "Sair" de ícone aparece no topo, inteiro na tela.
        await page.setViewportSize({ width: 1024, height: 900 });
        await expect(sairDoTopo).toBeVisible();
        await expect(sairDoTopo).toBeInViewport({ ratio: 1 });
        expect((await sobras(page)).topo).toBeLessThanOrEqual(0);

        // De volta a 768 px: Tab até o "Sair" do menu da conta e Enter encerra a sessão.
        await page.setViewportSize({ width: 768, height: 900 });
        await expect(sairDoTopo).toBeHidden();
        await conta.focus();
        await page.keyboard.press('Enter');
        await expect(sairDaConta).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(page.getByRole('menuitem', { name: 'Minha conta' })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(sairDaConta).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
    } finally {
        await contexto.close();
    }
});
