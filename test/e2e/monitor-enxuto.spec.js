// Monitor enxuto e controles por estado (fase 4, C2; G4-S9, D10, D11 e contrato C12 do G4:
// UXI-19, UXI-06). No navegador de verdade, com a aplicação preparada do seed
// (Avaliacao_FUTEC_5):
// - a barra do Monitor mostra só o que cabe na prova preparada (Iniciar, +5 min, Aviso à
//   turma e Mais ações; sem Pausar nem Finalizar);
// - a linha do aluno tem ícone, Foco (só travado) e o menu; IP e Versão só a partir de xl;
//   abaixo de lg cada aluno é um cartão, sem rolar de lado, e o menu do aluno funciona pelo
//   teclado (Enter abre no primeiro item, Esc fecha e devolve o foco);
// - /provas?prova=<chave> abre a prova, o cartão "Aplicação online" mostra os controles da
//   preparada e /provas não rola de lado a 320 nem a 375 px (sobra da J0: rolava 56 px).
const { test, expect } = require('@playwright/test');

test.describe.configure({ mode: 'serial' });

const EXAM = 'Avaliacao_FUTEC_5';

test.beforeAll(async ({ request }) => {
    await request.post('/api/test/seed');
});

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

// Quanto a página e o <main> rolam de lado (0: nada).
async function sobraLateral(page) {
    return page.evaluate(() => {
        const main = document.querySelector('main');
        return {
            pagina: document.documentElement.scrollWidth - window.innerWidth,
            main: main ? main.scrollWidth - main.clientWidth : 0,
        };
    });
}

async function abrirMonitor(page, largura) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.goto('/monitor');
    const barra = page.getByTestId('monitor-action-bar');
    await expect(barra).toHaveAttribute('data-estado', 'preparada', { timeout: 15000 });
    await expect(page.getByText(/Alice Aluna/).first()).toBeVisible({ timeout: 15000 });
    return barra;
}

test('[UC-MONITOR-002] [UC-MONITOR-003] Monitor: barra da preparada, linha enxuta por largura e cartões pelo teclado', async ({ page }) => {
    test.setTimeout(90000);
    await entrar(page);

    const barra = await abrirMonitor(page, 1280);
    await expect(barra.getByRole('button', { name: 'Iniciar prova e avisar alunos' })).toBeVisible();
    await expect(barra.getByRole('button', { name: 'Pausar' })).toHaveCount(0);
    await expect(barra.getByRole('button', { name: 'Finalizar' })).toHaveCount(0);
    const tabela = page.getByRole('table', { name: 'Alunos desta aplicação' });
    await expect(tabela.getByRole('columnheader')).toHaveText(['Aluno', 'IP', 'Status', 'Versão', 'Tempo', 'Progresso', 'Atalhos', 'Foco', 'Ações']);
    const linha = tabela.getByRole('row').filter({ hasText: 'Alice Aluna' });
    await expect(linha.getByRole('button', { name: 'Ver respostas de Alice Aluna' })).toBeVisible();
    await expect(linha.getByRole('button', { name: 'Mais ações de Alice Aluna' })).toBeVisible();
    for (const antigo of ['Tempo', 'Msg']) await expect(linha.getByRole('button', { name: antigo, exact: true })).toHaveCount(0);
    expect(await sobraLateral(page)).toEqual({ pagina: 0, main: 0 });

    await abrirMonitor(page, 1024);
    await expect(tabela.getByRole('columnheader')).toHaveText(['Aluno', 'Status', 'Tempo', 'Progresso', 'Atalhos', 'Foco', 'Ações']);
    // A tabela cabe no quadro: nada de Foco e Ações escondidos na rolagem lateral.
    expect(await tabela.evaluate((no) => no.parentElement.scrollWidth - no.parentElement.clientWidth)).toBeLessThanOrEqual(0);

    for (const largura of [900, 375]) {
        await abrirMonitor(page, largura);
        await expect(page.getByRole('table')).toHaveCount(0);
        const cartao = page.getByRole('article', { name: 'Alice Aluna' });
        await expect(cartao).toBeVisible();
        expect(await sobraLateral(page), `Monitor a ${largura} px`).toEqual({ pagina: 0, main: 0 });
    }
    const menu = page.getByRole('button', { name: 'Mais ações de Alice Aluna' });
    const caixa = await menu.boundingBox();
    expect(Math.round(caixa.width)).toBeGreaterThanOrEqual(44);
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Ajustar tempo' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Enviar mensagem' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(menu).toBeFocused();
});

test('[UC-APLICACAO-003] [UC-APLICACAO-004] Provas: o link ?prova= abre a prova com os controles da preparada e a tela não rola de lado', async ({ page }) => {
    test.setTimeout(90000);
    await entrar(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/provas?prova=${EXAM}`);
    const voltar = page.getByRole('button', { name: 'Voltar para provas' });
    await expect(voltar).toBeVisible({ timeout: 15000 });
    const controles = page.getByRole('group', { name: 'Controles da aplicação' });
    await expect(controles).toHaveAttribute('data-estado', 'preparada');
    await expect(controles.getByRole('button')).toHaveText(['Abrir Monitor', 'Cancelar aplicação']);
    for (const antigo of ['Pausar', 'Retomar', 'Finalizar', 'Bloquear']) await expect(page.getByRole('button', { name: antigo, exact: true })).toHaveCount(0);
    await voltar.click();
    await expect(page).not.toHaveURL(/prova=/);
    await page.locator('.pvb-exam', { hasText: EXAM }).first().click();
    await expect(page).toHaveURL(new RegExp(`\\?prova=${EXAM}$`));

    for (const largura of [320, 375]) {
        await page.setViewportSize({ width: largura, height: 800 });
        await page.goto('/provas');
        await expect(page.getByRole('heading', { name: 'Provas', level: 1 })).toBeVisible({ timeout: 15000 });
        await expect(page.locator('.pvb-exam').first()).toBeVisible({ timeout: 15000 });
        expect(await sobraLateral(page), `/provas a ${largura} px`).toEqual({ pagina: 0, main: 0 });
        await page.goto(`/provas?prova=${EXAM}`);
        await expect(voltar).toBeVisible({ timeout: 15000 });
        expect(await sobraLateral(page), `/provas?prova a ${largura} px`).toEqual({ pagina: 0, main: 0 });
    }
});
