// Casca acessível (fase 4, B1 = G2-S5; ACS-11, ACS-18, ACS-X1 e ACS-08). Antes:
// - o título da aba era sempre o nome da escola, em toda tela (WCAG 2.4.2);
// - não havia "Ir para o conteúdo" no visual padrão (17 a 22 Tabs até a página) e, depois de
//   escolher uma tela no menu, o foco ficava no link do menu;
// - o botão "Menu" do celular não dizia se estava aberto, o foco não entrava no menu e o Esc
//   não fechava;
// - aberto numa janela estreita (700 px, ou zoom de 200%) e alargado, o menu lateral ficava à
//   vista mas inerte: o clique em "Chamada" não chegava ao link;
// - a animação de entrada deixava um transform no fim, que prendia os position: fixed da página.
// Aqui a medida é a do navegador, no painel (professor e administrador), no portal do aluno e no
// visual Lumen.
const { test, expect } = require('@playwright/test');

test.describe.configure({ mode: 'serial' });

let token = '';
let escola = 'IClass';
const definirVisual = (request, interfacePreset) => request.post('/api/branding', { headers: { 'x-admin-session': token }, data: { interfacePreset } });

test.beforeAll(async ({ request }) => {
    await request.post('/api/test/seed');
    const login = await request.post('/api/session/admin-login', { data: { email: 'admin@teste.local', password: 'teste' } });
    token = (await login.json()).sessionToken;
    expect((await definirVisual(request, 'premium')).ok()).toBe(true);
    const marca = await (await request.get('/api/branding')).json();
    escola = (marca && marca.displayName) || 'IClass';
});

test.afterAll(async ({ request }) => {
    await definirVisual(request, 'premium');
});

// quem: 'Professor' ou 'Administrador' (dentro da turma 1DES) ou 'Aluno'.
async function entrar(page, quem) {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: quem, exact: true }).first().click();
    if (quem === 'Aluno') {
        await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15000 });
        return;
    }
    const escolha = page.getByRole('heading', { name: 'Escolher curso e turma' });
    const dashboard = page.getByRole('heading', { name: 'Dashboard', level: 1 });
    await expect(escolha.or(dashboard)).toBeVisible({ timeout: 15000 });
    if (await escolha.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma 1DES/ }).first().click();
    }
    await expect(dashboard).toBeVisible({ timeout: 15000 });
}

const estadoDoMenu = (page) => page.evaluate(() => {
    const menu = document.getElementById('menu-principal');
    const caixa = menu.getBoundingClientRect();
    return { inert: menu.hasAttribute('inert'), ariaHidden: menu.getAttribute('aria-hidden'), visivel: caixa.right > 0 && caixa.width > 0 };
});

const foco = (page) => page.evaluate(() => {
    const el = document.activeElement;
    return { tag: el.tagName, id: el.id || '', texto: (el.textContent || '').trim().slice(0, 60), dentroDoMenu: !!el.closest('#menu-principal'), dentroDoPainelLumen: !!el.closest('#lumen-navigation-panel') };
});

test('[UC-CASCA-016] janela aberta a 700 px e alargada para 1366: o menu lateral fica usável sem recarregar (ACS-X1)', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 700, height: 900 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page, 'Professor');
        expect(await estadoDoMenu(page)).toMatchObject({ inert: true, ariaHidden: 'true' });
        await page.setViewportSize({ width: 1366, height: 900 });
        await expect.poll(() => estadoDoMenu(page)).toEqual({ inert: false, ariaHidden: null, visivel: true });
        // O botão "Menu" some (menu fixo); o clique em "Chamada" chega ao link.
        await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeHidden();
        await page.locator('#menu-principal').getByRole('link', { name: 'Chamada', exact: true }).click({ timeout: 5000 });
        await expect(page.getByRole('heading', { name: 'Chamada', level: 1 })).toBeVisible({ timeout: 15000 });

        // No sentido inverso: largo e estreitado, a gaveta não fica aberta por cima da página.
        await page.setViewportSize({ width: 683, height: 900 });
        await expect.poll(() => estadoDoMenu(page)).toMatchObject({ inert: true, ariaHidden: 'true', visivel: false });
        const noConteudo = await page.evaluate(() => {
            const main = document.getElementById('conteudo').getBoundingClientRect();
            const el = document.elementFromPoint(main.left + 40, main.top + 40);
            return !!el && !el.closest('#menu-principal');
        });
        expect(noConteudo).toBe(true);
        await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveAttribute('aria-expanded', 'false');
    } finally {
        await contexto.close();
    }
});

test('[UC-CASCA-017] painel: "Ir para o conteúdo", título da aba por página e foco no título depois de trocar de tela (ACS-11)', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page, 'Administrador');
        await expect(page).toHaveTitle(`Dashboard · ${escola}`);
        // Recarrega para o Tab começar do topo da página (como quem abre o endereço).
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible({ timeout: 15000 });
        await page.keyboard.press('Tab');
        const pular = page.getByRole('link', { name: 'Ir para o conteúdo' });
        await expect(pular).toBeFocused();
        await expect(pular).toBeInViewport();
        await page.keyboard.press('Enter');
        expect(await foco(page)).toMatchObject({ tag: 'MAIN', id: 'conteudo' });
        expect(new URL(page.url()).hash).toBe('');
        // O próximo Tab já está dentro da página (antes eram 17 a 22 Tabs pelo menu).
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => !!document.activeElement.closest('#conteudo'))).toBe(true);

        // Menu pelo teclado: Enter num link leva o foco ao título da tela nova e a aba muda.
        // "Alunos da turma" é o nome do menu e da aba (B2); o h1 da tela fica "Alunos" até o A15.
        for (const [link, titulo, aba] of [['Chamada', 'Chamada', 'Chamada'], ['Provas', 'Provas', 'Provas'], ['Alunos da turma', /^Alunos( da turma)?$/, 'Alunos da turma']]) {
            await page.locator('#menu-principal').getByRole('link', { name: link, exact: true }).focus();
            await page.keyboard.press('Enter');
            const h1 = page.getByRole('heading', { name: titulo, level: 1 });
            await expect(h1).toBeVisible({ timeout: 15000 });
            await expect(h1).toBeFocused();
            await expect(page).toHaveTitle(`${aba} · ${escola}`);
        }
        // ACS-08: depois da entrada, a página não guarda transform (o position: fixed volta a
        // valer para a tela inteira).
        await expect.poll(() => page.evaluate(() => {
            const el = document.querySelector('#conteudo .app-enter');
            const estilo = el && getComputedStyle(el);
            return estilo ? `${estilo.transform}|${estilo.animationFillMode}` : 'sem .app-enter';
        })).toBe('none|backwards');
    } finally {
        await contexto.close();
    }
});

for (const tema of ['light', 'dark']) {
    test(`[UC-CASCA-018] celular 375 px (tema ${tema === 'light' ? 'claro' : 'escuro'}): botão Menu com estado, foco no primeiro link, Tab preso e Esc (ACS-18)`, async ({ browser }) => {
        const contexto = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, locale: 'pt-BR', colorScheme: tema });
        const page = await contexto.newPage();
        try {
            await entrar(page, 'Professor');
            // Com a gaveta aberta, o cabeçalho (e o botão) ficam inertes, fora da árvore de
            // acessibilidade: a procura inclui o que está escondido.
            const botao = page.getByRole('button', { name: 'Menu', exact: true, includeHidden: true });
            await expect(botao).toHaveAttribute('aria-expanded', 'false');
            await expect(botao).toHaveAttribute('aria-controls', 'menu-principal');
            await botao.focus();
            await page.keyboard.press('Enter');
            await expect(botao).toHaveAttribute('aria-expanded', 'true');
            await expect.poll(() => foco(page)).toMatchObject({ tag: 'A', dentroDoMenu: true });
            expect(await estadoDoMenu(page)).toMatchObject({ inert: false, ariaHidden: null });
            // 30 Tabs não saem do menu (antes iam para Tema, Sair e a página).
            for (let i = 0; i < 30; i += 1) {
                await page.keyboard.press('Tab');
                expect((await foco(page)).dentroDoMenu, `Tab ${i + 1}`).toBe(true);
            }
            await page.keyboard.press('Shift+Tab');
            expect((await foco(page)).dentroDoMenu).toBe(true);
            await page.keyboard.press('Escape');
            await expect(botao).toHaveAttribute('aria-expanded', 'false');
            await expect(botao).toBeFocused();
            await expect.poll(() => estadoDoMenu(page)).toMatchObject({ inert: true, ariaHidden: 'true' });
            // Escolher uma tela pela gaveta: fecha e o foco vai para o título da tela nova.
            await botao.click();
            await page.locator('#menu-principal').getByRole('link', { name: 'Chamada', exact: true }).click();
            const h1 = page.getByRole('heading', { name: 'Chamada', level: 1 });
            await expect(h1).toBeVisible({ timeout: 15000 });
            await expect(h1).toBeFocused();
            await expect(botao).toHaveAttribute('aria-expanded', 'false');
            expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        } finally {
            await contexto.close();
        }
    });
}

test('[UC-CASCA-019] portal do aluno: título da aba, menu do celular com Esc e "Ir para o conteúdo"', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page, 'Aluno');
        const botao = page.getByRole('button', { name: 'Menu', exact: true, includeHidden: true });
        await expect(botao).toHaveAttribute('aria-controls', 'menu-principal');
        await botao.click();
        await expect(botao).toHaveAttribute('aria-expanded', 'true');
        await expect.poll(() => foco(page)).toMatchObject({ tag: 'A', dentroDoMenu: true, texto: 'Início' });
        await page.keyboard.press('Escape');
        await expect(botao).toBeFocused();
        await botao.click();
        await page.locator('#menu-principal').getByRole('link', { name: 'Provas', exact: true }).click();
        await expect(page).toHaveURL(/\/aluno\/provas$/);
        await expect(page).toHaveTitle(`Provas · ${escola}`);
        const h1 = page.getByRole('heading', { name: 'Provas', level: 1 });
        await expect(h1).toBeFocused();
        // "Ir para o conteúdo" é o primeiro Tab também no portal.
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Provas', level: 1 })).toBeVisible({ timeout: 15000 });
        await page.keyboard.press('Tab');
        await expect(page.getByRole('link', { name: 'Ir para o conteúdo' })).toBeFocused();
        await page.keyboard.press('Enter');
        expect(await foco(page)).toMatchObject({ tag: 'MAIN', id: 'conteudo' });
    } finally {
        await contexto.close();
    }
});

test('[UC-CASCA-020] visual Lumen: "Ir para o conteúdo" leva ao <main id="conteudo">, menu completo com foco no primeiro link e Esc', async ({ browser, request }) => {
    expect((await definirVisual(request, 'lumen')).ok()).toBe(true);
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page, 'Administrador');
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible({ timeout: 15000 });
        await expect(page).toHaveTitle(`Dashboard · ${escola}`);
        await page.keyboard.press('Tab');
        await expect(page.getByRole('link', { name: 'Ir para o conteúdo' })).toBeFocused();
        await page.keyboard.press('Enter');
        expect(await foco(page)).toMatchObject({ tag: 'MAIN', id: 'conteudo' });
        const abrir = page.getByRole('button', { name: /^Abrir todos os módulos/ });
        await abrir.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('dialog', { name: 'Todos os módulos' })).toBeVisible();
        await expect.poll(() => foco(page)).toMatchObject({ tag: 'A', dentroDoPainelLumen: true });
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Todos os módulos' })).toBeHidden();
        await expect(abrir).toBeFocused();
        // Página escolhida no menu completo: foco no título dela.
        await abrir.click();
        await page.getByRole('dialog', { name: 'Todos os módulos' }).getByRole('link', { name: 'Chamada', exact: true }).click();
        const h1 = page.getByRole('heading', { name: 'Chamada', level: 1 });
        await expect(h1).toBeVisible({ timeout: 15000 });
        await expect(h1).toBeFocused();
        await expect(page).toHaveTitle(`Chamada · ${escola}`);
    } finally {
        await contexto.close();
        await definirVisual(request, 'premium');
    }
});

// Trilha do topo legível (fase 4, B2 ajuste 1; D4 do G4, UXI-13). Antes, entre 640 e 1279 px, a
// trilha nova de três itens ficava cortada até não dar para ler ("I > C. > Assistente…" a
// 768 px, "Insti… > Contas d… > Nova c…" a 1024) e nenhum item tinha title.
test('[UC-NAV-007] trilha do topo legível: escondida abaixo de 1024 px; a 1024, página filha sem o grupo e sem corte; a 1280, inteira', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    // Os itens à vista na trilha: texto, title, corte (o texto com "...") e aria-current.
    const trilha = () => page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="Trilha"]');
        if (!nav || getComputedStyle(nav).display === 'none') return null;
        return [...nav.querySelectorAll('li')].filter((li) => getComputedStyle(li).display !== 'none').map((li) => {
            const el = li.querySelector('a, span');
            return { texto: el.textContent, title: el.getAttribute('title'), cortado: el.scrollWidth > el.clientWidth, atual: el.getAttribute('aria-current') };
        });
    });
    const esperado = (textos) => textos.map((texto, i) => ({ texto, title: texto, cortado: false, atual: i === textos.length - 1 ? 'page' : null }));
    try {
        await entrar(page, 'Administrador');
        // Trilhas com folga também com uma fonte mais larga que a Inter (a do sistema, no CI):
        // a de "Assistente de horários" cabe a 1024 px com a Inter e pode perder uma letra com
        // outra fonte, e aí o nome inteiro fica no title.
        const casos = [
            { url: '/admins/novo', h1: 'Nova conta', 1280: ['Instituição', 'Contas de acesso', 'Nova conta'], 1024: ['Contas de acesso', 'Nova conta'] },
            { url: '/diretorio/novo', h1: 'Novo aluno', 1280: ['Instituição', 'Diretório de alunos', 'Novo aluno'], 1024: ['Diretório de alunos', 'Novo aluno'] },
            { url: '/avisos', h1: 'Avisos', 1280: ['Gestão', 'Avisos'], 1024: ['Gestão', 'Avisos'] },
        ];
        for (const largura of [1280, 1024]) {
            await page.setViewportSize({ width: largura, height: 900 });
            for (const caso of casos) {
                await page.goto(caso.url);
                await expect(page.getByRole('heading', { name: caso.h1, level: 1 })).toBeVisible({ timeout: 15000 });
                await expect.poll(trilha, { message: `${largura} px ${caso.url}` }).toEqual(esperado(caso[largura]));
            }
        }
        // A 1024 px a tela-mãe continua link.
        await page.goto('/admins/novo');
        await page.getByRole('navigation', { name: 'Trilha' }).getByRole('link', { name: 'Contas de acesso' }).click();
        await expect(page.getByRole('heading', { name: 'Contas de acesso', level: 1 })).toBeVisible({ timeout: 15000 });
        // Abaixo de 1024 px a trilha some (só o h1 diz onde se está) e nada rola de lado.
        for (const largura of [768, 640]) {
            await page.setViewportSize({ width: largura, height: 900 });
            await page.goto('/admins/novo');
            await expect(page.getByRole('heading', { name: 'Nova conta', level: 1 })).toBeVisible({ timeout: 15000 });
            expect(await trilha(), `${largura} px`).toBeNull();
            expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        }
    } finally {
        await contexto.close();
    }
});
