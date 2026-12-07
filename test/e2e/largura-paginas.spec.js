// Largura das páginas do painel (fase 4, F2c; contrato C3 do G4; UXI-13 e UXI-06). Antes cada
// página escolhia a própria largura e se centralizava (max-w-* com mx-auto): a 1440 px o título
// começava em x=312 no Dashboard, 344 na Biblioteca e 408 em Avisos, e "pulava" ao trocar de
// tela. Com o PageContainer na raiz, as três larguras (leitura 896 px, padrao 1152 px, largo
// 1500 px) ficam alinhadas à esquerda no mesmo quadro, que também fica à esquerda (desenho G4,
// D5): o título começa no mesmo ponto em toda página, no Premium e no Lumen, e nenhuma delas
// passa a rolar de lado no celular.
const { test, expect } = require('@playwright/test');

test.describe.configure({ mode: 'serial' });

const PAGINAS = [
    { rota: '/', tamanho: 'largo' },
    { rota: '/monitor', tamanho: 'largo' },
    { rota: '/tarefas', tamanho: 'padrao' },
    { rota: '/biblioteca', tamanho: 'padrao' },
    { rota: '/chamada', tamanho: 'padrao' },
    { rota: '/avisos', tamanho: 'leitura' },
    { rota: '/sistema', tamanho: 'leitura' },
    { rota: '/ajuda', tamanho: 'padrao' },
];
const LARGURA = { leitura: 896, padrao: 1152, largo: 1500 };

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

// Administrador dentro da turma 1DES (o uso normal do painel).
async function entrar(page) {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Administrador', exact: true }).first().click();
    const escolha = page.getByRole('heading', { name: 'Selecione o curso e a turma' });
    const dashboard = page.getByRole('heading', { name: 'Dashboard' });
    await expect(escolha.or(dashboard)).toBeVisible({ timeout: 15000 });
    if (await escolha.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma 1DES/ }).first().click();
    }
    await expect(dashboard).toBeVisible({ timeout: 15000 });
}

// Mede a raiz da página aberta. Espera a raiz do tamanho certo com o título: logo depois de
// carregar, o portão "Selecione o curso e a turma" (padrao) pode aparecer um instante enquanto
// a turma escolhida é restaurada. Se a página tiver outro tamanho, a espera estoura aqui.
async function medir(page, rota, tamanho) {
    await page.goto(rota);
    await page.waitForLoadState('networkidle');
    const raiz = page.locator(`[data-page-container="${tamanho}"]`).filter({ has: page.locator('h1') });
    await expect(raiz, `${rota} com <PageContainer size="${tamanho}"> e título`).toHaveCount(1, { timeout: 15000 });
    await expect(raiz.locator('h1').first()).toBeVisible();
    return raiz.evaluate((no) => {
        const titulo = no.querySelector('h1');
        const caixa = no.getBoundingClientRect();
        const quadro = no.parentElement;
        const area = quadro.parentElement;
        const estiloArea = getComputedStyle(area);
        return {
            tamanho: no.dataset.pageContainer,
            esquerda: Math.round(caixa.left),
            largura: Math.round(caixa.width),
            quadro: Math.round(quadro.getBoundingClientRect().width),
            quadroEsquerda: Math.round(quadro.getBoundingClientRect().left),
            // Começo do conteúdo da área que segura o quadro (depois da borda e do padding).
            areaEsquerda: Math.round(area.getBoundingClientRect().left + parseFloat(estiloArea.borderLeftWidth) + parseFloat(estiloArea.paddingLeft)),
            titulo: Math.round(titulo.getBoundingClientRect().left),
            sobra: document.documentElement.scrollWidth - window.innerWidth,
            raizes: document.querySelectorAll('[data-page-container]').length,
        };
    });
}

for (const visual of ['premium', 'lumen']) {
    test(`[UC-CONTRASTE-018] ${visual}: o título começa no mesmo ponto em toda página e a largura vem do tamanho`, async ({ page, request }) => {
        await definirVisual(request, visual);
        await page.setViewportSize({ width: 1440, height: 900 });
        await entrar(page);
        const titulos = {};
        for (const largura of [1440, 1920]) {
            await page.setViewportSize({ width: largura, height: 900 });
            const medidas = [];
            for (const { rota, tamanho } of PAGINAS) {
                const medida = await medir(page, rota, tamanho);
                expect(medida.raizes, `${rota}: uma raiz só`).toBe(1);
                expect(medida.titulo, `${rota}: título no começo da raiz`).toBe(medida.esquerda);
                // Desenho G4, D5: o quadro de 1500 px também fica à esquerda, sem mx-auto.
                expect(medida.quadroEsquerda, `${rota}: quadro à esquerda a ${largura} px`).toBe(medida.areaEsquerda);
                expect(medida.largura, `${rota}: largura a ${largura} px`).toBeLessThanOrEqual(LARGURA[tamanho]);
                expect(medida.sobra, `${rota}: sem rolar de lado a ${largura} px`).toBeLessThanOrEqual(0);
                medidas.push({ rota, ...medida });
            }
            const pontos = [...new Set(medidas.map((medida) => medida.titulo))];
            expect(pontos, `x do título a ${largura} px: ${JSON.stringify(medidas)}`).toHaveLength(1);
            // Cada tamanho ocupa a largura dele ou o quadro inteiro, o que for menor (a 1920 px no
            // Premium o quadro tem 1500 px e as três larguras aparecem; o Lumen limita a área a 1460 px).
            for (const medida of medidas) expect(medida.largura, `${medida.rota} a ${largura} px`).toBe(Math.min(LARGURA[medida.tamanho], medida.quadro));
            if (largura === 1920 && visual === 'premium') expect(medidas.map((medida) => medida.quadro)).toEqual(medidas.map(() => 1500));
            titulos[largura] = pontos[0];
        }
        // No Premium a área cresce com a tela e o quadro não se centraliza: o título fica no
        // mesmo x a 1440 e a 1920 px (antes ia de 312 para 346). O Lumen centraliza a própria
        // área (1460 px, junto com a barra de cima); dentro dela o quadro fica à esquerda.
        if (visual === 'premium') expect(titulos[1920], `x do título a 1440 e 1920 px`).toBe(titulos[1440]);
    });
}

test('[UC-CONTRASTE-018] no celular (375 px) as páginas não rolam de lado', async ({ page, request }) => {
    await definirVisual(request, 'premium');
    await page.setViewportSize({ width: 375, height: 800 });
    await entrar(page);
    for (const { rota, tamanho } of PAGINAS) {
        const medida = await medir(page, rota, tamanho);
        expect(medida.sobra, `${rota} a 375 px`).toBeLessThanOrEqual(0);
        expect(medida.titulo, rota).toBe(medida.esquerda);
    }
});
