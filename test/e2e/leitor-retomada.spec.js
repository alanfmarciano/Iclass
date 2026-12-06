// Retomada da leitura no aparelho (fase 4, AG3; G3-S2 do desenho: UXA-11, D5 do G3).
// O aluno lê uma unidade longa até o meio, sai e volta: o leitor rola até o parágrafo onde
// ele parou e mostra "Continuando de onde você parou" com "Voltar ao início". Na revisão do
// AG3 o aviso ficava no começo do texto, fora da tela (a retomada rola para baixo dele), e
// os testes só contavam o nó. Aqui se mede de verdade, no celular de 375 px e no
// computador de 1280 px: o aviso fica dentro da área que rola, preso no topo, e não cobre
// o parágrafo retomado; "Voltar ao início" leva ao topo e o aviso some.
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes, descreverResultado } = require('./support/acessibilidade');

const COURSE = 'curso_legacy_01';
const UNIT = 'Apostila_FECOP_4';
const MOBILE = { viewport: { width: 375, height: 700 }, hasTouch: true, isMobile: true };
const DESKTOP = { viewport: { width: 1280, height: 900 } };
// O leitor tinha dívida de contraste anterior ao AG3 no tema claro (a dica "Clique em um
// parágrafo" e o selo "Concluída" no texto; no computador, a barra lateral e o caminho do
// topo). Os tokens de contraste do F2a (C-TOKENS) zeraram: agora o axe inteiro vale, e o
// aviso continua conferido à parte (nenhum nó com contraste baixo dentro dele).

// Apostila longa: 6 seções com 6 parágrafos cada (o 20º fica bem abaixo da primeira tela).
const APOSTILA = ['# Retomada da leitura', ''];
for (let secao = 1; secao <= 6; secao += 1) {
    APOSTILA.push(`## Seção ${secao}`, '');
    for (let n = 1; n <= 6; n += 1) {
        APOSTILA.push(`Parágrafo ${(secao - 1) * 6 + n} da seção ${secao}: texto comprido o bastante para ocupar algumas linhas no celular e empurrar o resto da apostila para baixo.`, '');
    }
}

async function gravarApostila(request) {
    const login = await request.post('/api/session/admin-login', { data: { email: 'professor@teste.local', password: 'teste' } });
    expect(login.ok(), await login.text()).toBeTruthy();
    const token = (await login.json()).sessionToken;
    const res = await request.put(`/api/admin/material/${UNIT}`, {
        headers: { 'x-admin-session': token },
        data: { markdownText: APOSTILA.join('\n'), courseId: COURSE, scope: 'course' },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
}

// Login pelo formulário: o acesso rápido refaz a semente.
async function entrarComoAluno(browser, options) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByLabel('E-mail ou matrícula').fill('aluno@teste.local');
    await page.getByLabel('Senha', { exact: true }).fill('teste');
    await page.getByRole('button', { name: 'Entrar como aluno' }).click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
    return { context, page };
}

async function abrirUnidade(page) {
    await page.goto(`/aluno/modulos?unidade=${UNIT}`);
    await expect(page.locator('article.prose-iclass h1')).toHaveText('Retomada da leitura', { timeout: 15000 });
}

// Rola a área do leitor (o <main> da casca) até o parágrafo, como o aluno lendo.
async function lerAte(page, texto) {
    await page.evaluate((wanted) => {
        const alvo = Array.from(document.querySelectorAll('article p')).find((p) => p.textContent.startsWith(wanted));
        alvo.scrollIntoView({ block: 'start', behavior: 'instant' });
    }, texto);
}

async function medidas(page, texto) {
    return page.evaluate((wanted) => {
        const main = document.querySelector('main');
        const area = main.getBoundingClientRect();
        const aviso = Array.from(document.querySelectorAll('[data-testid="aviso-retomada"] span'))
            .find((span) => span.textContent === 'Continuando de onde você parou.');
        const botao = Array.from(document.querySelectorAll('[data-testid="aviso-retomada"] button'))
            .find((button) => button.textContent.includes('Voltar ao início'));
        const alvo = Array.from(document.querySelectorAll('article p')).find((p) => p.textContent.startsWith(wanted));
        const caixa = (el) => (el ? (({ top, bottom, left, right }) => ({ top, bottom, left, right }))(el.getBoundingClientRect()) : null);
        return {
            area: { top: area.top, bottom: Math.min(area.bottom, window.innerHeight) },
            aviso: caixa(aviso && aviso.closest('div')),
            botao: caixa(botao),
            alvo: caixa(alvo),
            rolou: main.scrollTop,
            lateral: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        };
    }, texto);
}

test.beforeEach(async ({ request }) => {
    await request.post('/api/test/seed');
});

for (const [nome, options] of [['celular 375 px', MOBILE], ['computador 1280 px', DESKTOP]]) {
    test(`[UC-LEITOR-004] retomada da leitura no ${nome}: o aviso fica à vista, preso no topo, sem cobrir o parágrafo`, async ({ browser, request }) => {
        test.setTimeout(90000);
        await gravarApostila(request);
        const { context, page } = await entrarComoAluno(browser, options);
        try {
            await abrirUnidade(page);
            await lerAte(page, 'Parágrafo 20 ');
            // A posição é gravada 400 ms depois que a rolagem para.
            await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('iclass-leitura:')).length)).toBe(1);

            await page.goto('/aluno');
            await abrirUnidade(page);
            const aviso = page.getByText('Continuando de onde você parou.');
            await expect(aviso).toBeVisible();
            // A rolagem do <main> é suave (scroll-behavior: smooth) e a entrada da página
            // (.app-enter, 0,6 s) desloca o texto: o leitor rola de novo no fim dela. Espera o
            // parágrafo parar (mesma posição em leituras seguidas), sem passar de 5 s.
            let antes = null;
            await expect.poll(async () => {
                const agora = await medidas(page, 'Parágrafo 20 ');
                const parado = !!antes && agora.rolou > 200 && agora.rolou === antes.rolou && Math.abs(agora.alvo.top - antes.alvo.top) < 0.5;
                antes = agora;
                return parado;
            }, { intervals: [300], timeout: 5000 }).toBe(true);

            const m = await medidas(page, 'Parágrafo 20 ');
            const detalhe = JSON.stringify(m);
            // O aviso e o botão ficam dentro da área visível do leitor.
            expect(m.aviso, detalhe).not.toBeNull();
            expect(m.aviso.top, detalhe).toBeGreaterThanOrEqual(m.area.top);
            expect(m.aviso.bottom, detalhe).toBeLessThanOrEqual(m.area.bottom);
            expect(m.botao.top, detalhe).toBeGreaterThanOrEqual(m.area.top);
            expect(m.botao.bottom, detalhe).toBeLessThanOrEqual(m.area.bottom);
            // O parágrafo retomado aparece logo abaixo do aviso, sem ficar por baixo dele.
            expect(m.alvo.top, detalhe).toBeGreaterThanOrEqual(m.aviso.bottom);
            expect(m.alvo.top - m.aviso.bottom, detalhe).toBeLessThan(80);
            expect(m.alvo.bottom, detalhe).toBeLessThanOrEqual(m.area.bottom);
            expect(m.lateral, detalhe).toBe(false);

            // Acessibilidade do leitor com o aviso preso no topo, nos dois temas.
            for (const resultado of await auditarTemas(page, `Leitor retomado ${nome}`)) {
                const contraste = resultado.violacoes.find((v) => v.id === 'color-contrast');
                const noAviso = await page.evaluate((alvos) => alvos.filter((alvo) => {
                    try { return !!document.querySelector(alvo)?.closest('[data-testid="aviso-retomada"]'); } catch { return false; }
                }), contraste ? contraste.alvos : []);
                expect(noAviso, `Contraste baixo no aviso de retomada: ${descreverResultado(resultado)}`).toEqual([]);
                esperarSemViolacoes(resultado);
            }
            await expect(aviso).toBeVisible();

            // "Voltar ao início" (à vista, sem rolar até ele) leva ao topo e tira o aviso.
            await page.getByRole('button', { name: 'Voltar ao início' }).click();
            await expect(aviso).toHaveCount(0);
            await expect.poll(() => page.evaluate(() => document.querySelector('main').scrollTop), { timeout: 5000 }).toBeLessThan(150);
            await expect(page.getByTestId('posicao-unidade')).toBeFocused();
        } finally {
            await context.close();
        }
    });
}

// Pendência do AG3 (fase4-pre, AGpend): a posição recuava um parágrafo a cada vez que o
// aluno reabria a unidade sem rolar (no celular, p20, p19, p18...): a rolagem da retomada
// gravava o parágrafo de antes, que fica por baixo do aviso preso no topo.
async function posicaoGuardada(page) {
    return page.evaluate(() => {
        const chave = Object.keys(localStorage).find((key) => key.startsWith('iclass-leitura:'));
        return chave ? JSON.parse(localStorage.getItem(chave)).paragrafo : null;
    });
}

// Espera a rolagem do <main> parar por 600 ms (três leituras iguais, de 300 em 300 ms):
// mais que os 400 ms que o leitor espera para gravar a posição depois da última rolagem.
async function esperarRolagemParada(page, texto) {
    const leituras = [];
    await expect.poll(async () => {
        const agora = await medidas(page, texto);
        leituras.push(agora);
        const [a, b, c] = leituras.slice(-3);
        return !!c && c.rolou > 200 && a.rolou === c.rolou && b.rolou === c.rolou && Math.abs(a.alvo.top - c.alvo.top) < 0.5;
    }, { intervals: [300], timeout: 8000 }).toBe(true);
}

for (const [nome, options] of [['celular 375 px', MOBILE], ['computador 1280 px', DESKTOP]]) {
    test(`[UC-LEITOR-004] reabrir a unidade 3 vezes sem rolar mantém a posição no ${nome}`, async ({ browser, request }) => {
        test.setTimeout(120000);
        await gravarApostila(request);
        const { context, page } = await entrarComoAluno(browser, options);
        try {
            await abrirUnidade(page);
            await lerAte(page, 'Parágrafo 20 ');
            await expect.poll(() => posicaoGuardada(page)).toBe('p20');

            for (let vez = 1; vez <= 3; vez += 1) {
                await page.goto('/aluno');
                await abrirUnidade(page);
                await expect(page.getByText('Continuando de onde você parou.')).toBeVisible();
                await esperarRolagemParada(page, 'Parágrafo 20 ');
                const m = await medidas(page, 'Parágrafo 20 ');
                const detalhe = `reabertura ${vez}: ${JSON.stringify(m)}`;
                expect(await posicaoGuardada(page), detalhe).toBe('p20');
                // O parágrafo retomado continua logo abaixo do aviso.
                expect(m.alvo.top, detalhe).toBeGreaterThanOrEqual(m.aviso.bottom);
                expect(m.alvo.top - m.aviso.bottom, detalhe).toBeLessThan(80);
            }

            // O aluno rola com a roda do mouse até o parágrafo 25: a posição vai junto.
            await page.mouse.move(150, 400);
            await page.mouse.wheel(0, 10);
            await lerAte(page, 'Parágrafo 25 ');
            await expect.poll(() => posicaoGuardada(page)).toBe('p25');
        } finally {
            await context.close();
        }
    });
}
