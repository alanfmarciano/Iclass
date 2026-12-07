// Paleta Ctrl+K do painel (fase 4, B5 = G4-S3; UXI-13, decisão D6 e contrato C15 do G4). Antes
// não havia atalho: o professor achava a tela só pelo menu de dois níveis (e, dentro da turma,
// o grupo "Instituição" recolhido). Aqui a medida é a do navegador: Ctrl+K e Cmd+K, o combobox
// com a lista, o Enter que abre a tela com o foco no título, o Esc que devolve o foco, o campo
// com data-ctrl-k="local", os menus suspensos do topo que fecham com a paleta, a lupa do topo
// no celular sem rolagem lateral, os dois temas no axe (helper único, K2) e o visual Lumen.
const { test, expect } = require('@playwright/test');
const { auditarTela, esperarSemViolacoes } = require('./support/acessibilidade');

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

// Professor dentro da turma 1DES.
async function entrar(page) {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Professor', exact: true }).first().click();
    const escolha = page.getByRole('heading', { name: 'Escolher curso e turma' });
    const dashboard = page.getByRole('heading', { name: 'Dashboard', level: 1 });
    await expect(escolha.or(dashboard)).toBeVisible({ timeout: 15000 });
    if (await escolha.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma 1DES/ }).first().click();
    }
    await expect(dashboard).toBeVisible({ timeout: 15000 });
}

const caixa = (page) => page.getByRole('dialog', { name: 'Ir para uma tela' });
const campo = (page) => page.getByRole('combobox', { name: 'Nome da tela' });
const opcaoAtiva = (page) => page.evaluate(() => {
    const combobox = document.querySelector('[role="combobox"]');
    const id = combobox && combobox.getAttribute('aria-activedescendant');
    const el = id && document.getElementById(id);
    return el ? { nome: el.getAttribute('aria-label'), selecionada: el.getAttribute('aria-selected') } : null;
});
const foco = (page) => page.evaluate(() => {
    const el = document.activeElement;
    return { tag: el.tagName, texto: (el.textContent || '').trim().slice(0, 60), rotulo: el.getAttribute('aria-label') || '' };
});

test('[UC-BUSCA-007] Ctrl+K no painel a 1280 px: combobox, setas, Enter leva à tela com o foco no título e Esc devolve o foco', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        // Esc devolve o foco a quem estava com ele (um link do menu).
        const chamadaNoMenu = page.locator('#menu-principal').getByRole('link', { name: 'Chamada', exact: true });
        await chamadaNoMenu.focus();
        await page.keyboard.press('Control+K');
        await expect(caixa(page)).toBeVisible();
        await expect(campo(page)).toBeFocused();
        await expect(campo(page)).toHaveAttribute('aria-expanded', 'true');
        expect(await opcaoAtiva(page)).toEqual({ nome: 'Dashboard, Visão geral', selecionada: 'true' });
        await page.keyboard.press('Escape');
        await expect(caixa(page)).toHaveCount(0);
        await expect(chamadaNoMenu).toBeFocused();

        // Cmd+K (Mac) também abre; a lista filtra sem acento e as setas mudam a ativa.
        await page.keyboard.press('Meta+K');
        await expect(campo(page)).toBeFocused();
        await page.keyboard.type('forum');
        await expect(page.getByRole('option')).toHaveCount(1);
        expect(await opcaoAtiva(page)).toEqual({ nome: 'Fórum e dúvidas, Gestão', selecionada: 'true' });
        await page.keyboard.press('Control+A');
        await page.keyboard.type('alunos');
        await expect(page.getByRole('option')).toHaveCount(2);
        await page.keyboard.press('ArrowDown');
        expect((await opcaoAtiva(page)).nome).toBe('Diretório de alunos, Instituição');
        await page.keyboard.press('ArrowDown');
        expect((await opcaoAtiva(page)).nome).toBe('Alunos da turma, Gestão');
        // A contagem é lida pelo anunciador quando para de digitar.
        await expect(page.locator('[data-anunciador="polite"]')).toHaveText('2 telas encontradas');

        // Enter abre a tela: a caixa some, a aba diz o nome da tela e o foco vai para o h1.
        await page.keyboard.press('Control+A');
        await page.keyboard.type('cham');
        await page.keyboard.press('Enter');
        await expect(caixa(page)).toHaveCount(0);
        await expect(page).toHaveURL(/\/chamada$/);
        await expect(page.getByRole('heading', { name: 'Chamada', level: 1 })).toBeFocused({ timeout: 15000 });
        await expect(page).toHaveTitle(`Chamada · ${escola}`);

        // Tab fica dentro da caixa (campo e Fechar).
        await page.keyboard.press('Control+K');
        const rotulos = [];
        for (let i = 0; i < 4; i += 1) {
            await page.keyboard.press('Tab');
            rotulos.push((await foco(page)).rotulo);
        }
        expect(rotulos).toEqual(['Fechar', 'Nome da tela', 'Fechar', 'Nome da tela']);
        // Ctrl+K de novo fecha.
        await page.keyboard.press('Control+K');
        await expect(caixa(page)).toHaveCount(0);
    } finally {
        await contexto.close();
    }
});

test('[UC-BUSCA-007] campo com data-ctrl-k="local" fica com o Ctrl+K; num campo comum da página, o atalho é da paleta', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        // Um campo que pede o atalho para si (como faria o editor com Ctrl+K de link) e um comum.
        await page.evaluate(() => {
            const main = document.getElementById('conteudo');
            const local = document.createElement('div');
            local.setAttribute('data-ctrl-k', 'local');
            local.innerHTML = '<label>Campo com atalho próprio <textarea id="campo-local"></textarea></label>';
            const comum = document.createElement('label');
            comum.innerHTML = 'Campo comum <input id="campo-comum">';
            main.prepend(local, comum);
            window.__teclasDoCampo = 0;
            document.getElementById('campo-local').addEventListener('keydown', (event) => { if (event.ctrlKey && event.key.toLowerCase() === 'k') window.__teclasDoCampo += 1; });
        });
        await page.locator('#campo-local').focus();
        await page.keyboard.press('Control+K');
        await expect(caixa(page)).toHaveCount(0);
        expect(await page.evaluate(() => window.__teclasDoCampo)).toBe(1);
        await expect(page.locator('#campo-local')).toBeFocused();

        await page.locator('#campo-comum').focus();
        await page.keyboard.press('Control+K');
        await expect(caixa(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#campo-comum')).toBeFocused();
    } finally {
        await contexto.close();
    }
});

// B5, ajuste 1: com o menu da conta aberto, o Ctrl+K abria a paleta por cima e o menu ficava
// aberto atrás dela (o Esc da paleta não chegava a ele), e também na tela escolhida.
test('[UC-BUSCA-007] menu da conta e lista do sino abertos: o Ctrl+K os fecha, o Esc volta ao botão e a tela nova abre sem eles', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        const avatar = page.getByRole('button', { name: /^Menu da conta/ });
        const menuDaConta = page.getByRole('menu', { name: 'Sua conta' });
        await avatar.click();
        await expect(menuDaConta).toBeVisible();
        // Nem por um instante a paleta e o menu aparecem juntos (o fechamento vai na mesma
        // renderização da caixa que abre).
        await page.evaluate(() => {
            window.__paletaEMenuJuntos = 0;
            const observador = new MutationObserver(() => {
                if (document.querySelector('[data-paleta-telas]') && document.querySelector('[role="menu"]')) window.__paletaEMenuJuntos += 1;
            });
            observador.observe(document.body, { childList: true, subtree: true });
            window.__pararObservador = () => observador.disconnect();
        });
        await page.keyboard.press('Control+K');
        await expect(caixa(page)).toBeVisible();
        await expect(menuDaConta).toHaveCount(0);
        expect(await page.evaluate(() => { window.__pararObservador(); return window.__paletaEMenuJuntos; })).toBe(0);
        await page.keyboard.press('Escape');
        await expect(caixa(page)).toHaveCount(0);
        await expect(menuDaConta).toHaveCount(0);
        await expect(avatar).toBeFocused();
        await expect(avatar).toHaveAttribute('aria-expanded', 'false');

        const sino = page.getByRole('button', { name: /^Notificações/ });
        const listaDoSino = page.getByRole('dialog', { name: 'Notificações' });
        await sino.click();
        await expect(listaDoSino).toBeVisible();
        await page.keyboard.press('Control+K');
        await expect(listaDoSino).toHaveCount(0);
        await page.keyboard.type('avisos');
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/\/avisos$/);
        await expect(page.getByRole('heading', { name: 'Avisos', level: 1 })).toBeFocused({ timeout: 15000 });
        await expect(listaDoSino).toHaveCount(0);
        await expect(menuDaConta).toHaveCount(0);
    } finally {
        await contexto.close();
    }
});

test('[UC-BUSCA-007] paleta aberta sem violação do axe nos temas claro e escuro', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        for (const tema of ['claro', 'escuro']) {
            await page.keyboard.press('Control+K');
            await expect(caixa(page)).toBeVisible();
            await page.keyboard.type('a');
            const resultado = await auditarTela(page, `Paleta Ctrl+K (${tema})`, { tema, incluir: ['[data-paleta-telas]'] });
            esperarSemViolacoes(resultado);
            await page.keyboard.press('Escape');
            await expect(caixa(page)).toHaveCount(0);
        }
    } finally {
        await contexto.close();
    }
});

test('[UC-BUSCA-007] celular a 375 px: lupa no topo, caixa sem rolagem lateral e toque na tela', async ({ browser }) => {
    const contexto = await browser.newContext({ viewport: { width: 375, height: 740 }, locale: 'pt-BR', hasTouch: true, isMobile: true });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        const lupa = page.getByRole('button', { name: 'Ir para uma tela' });
        await expect(lupa).toBeVisible();
        await expect(lupa).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K');
        await lupa.tap();
        await expect(caixa(page)).toBeVisible();
        const medida = await page.evaluate(() => {
            const caixaEl = document.querySelector('[data-paleta-telas]').getBoundingClientRect();
            return { documento: document.documentElement.scrollWidth, janela: window.innerWidth, esquerda: caixaEl.left, direita: caixaEl.right };
        });
        expect(medida.documento).toBeLessThanOrEqual(medida.janela);
        expect(medida.esquerda).toBeGreaterThanOrEqual(0);
        expect(medida.direita).toBeLessThanOrEqual(medida.janela);
        for (const tema of ['claro', 'escuro']) {
            esperarSemViolacoes(await auditarTela(page, `Paleta a 375 px (${tema})`, { tema, incluir: ['[data-paleta-telas]'] }));
        }
        await campo(page).fill('avisos');
        await page.getByRole('option', { name: /^Avisos/ }).tap();
        await expect(page).toHaveURL(/\/avisos$/);
        await expect(caixa(page)).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    } finally {
        await contexto.close();
    }
});

test('[UC-BUSCA-007] visual Lumen: lupa no topo (também a 320 px) e Ctrl+K abrem a mesma paleta', async ({ browser, request }) => {
    expect((await definirVisual(request, 'lumen')).ok()).toBe(true);
    const contexto = await browser.newContext({ viewport: { width: 320, height: 740 }, locale: 'pt-BR' });
    const page = await contexto.newPage();
    try {
        await entrar(page);
        const lupa = page.getByRole('button', { name: 'Ir para uma tela' });
        await expect(lupa).toBeVisible();
        const topo = await page.evaluate(() => {
            const el = document.querySelector('.lumen-topbar');
            return { documento: document.documentElement.scrollWidth, janela: window.innerWidth, topoRola: el.scrollWidth > el.clientWidth };
        });
        expect(topo.documento).toBeLessThanOrEqual(topo.janela);
        expect(topo.topoRola).toBe(false);
        await lupa.click();
        await expect(campo(page)).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(lupa).toBeFocused();
        await page.setViewportSize({ width: 1280, height: 860 });
        await page.keyboard.press('Control+K');
        await page.keyboard.type('calend');
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/\/calendario$/);
        await expect(page.getByRole('heading', { name: 'Calendário', level: 1 })).toBeFocused({ timeout: 15000 });
    } finally {
        await contexto.close();
        await definirVisual(request, 'premium');
    }
});
