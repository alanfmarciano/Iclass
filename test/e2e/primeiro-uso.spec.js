const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const axeSource = require('axe-core').source;
const proc = require('../backend/fixtures/server-process.js');

// [UC-PRIMEIROUSO-005] Instalação nova de ponta a ponta (fase 3, A21 / P6-S7: UXI-04,
// OPS-09): um servidor de verdade (TEST_MODE=0, pasta de dados vazia, processo próprio
// e não o servidor de demonstração da e2e), o primeiro acesso, o assistente /bem-vindo
// nos quatro passos e o cartão Primeiros passos no Dashboard, no celular (375 px) e no
// computador (1280 px), com o axe em cada passo e no cartão (nenhuma violação crítica nem
// séria das regras WCAG A/AA).

test.describe.configure({ mode: 'serial' });

const serverChild = path.join(__dirname, '..', 'backend', 'fixtures', 'server-main-child.js');
let server = null;
let root = null;

test.beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-e2e-primeiro-uso-'));
    const port = await proc.freePort();
    server = proc.launch(serverChild, {
        dataDir: path.join(root, 'data'),
        port,
        env: { TEST_MODE: '0', ICLASS_VERIFY_SAVES: '1', ICLASS_CONTENT_DIR: path.join(root, 'content'), ICLASS_ARCHIVE_DIR: path.join(root, 'arquivados') },
    });
    await proc.waitForHealth(server.base, { exited: server.exited, timeoutMs: 60000 });
});

test.afterAll(async () => {
    if (server) {
        server.child.kill('SIGTERM');
        await server.exited;
        expect(server.output()).not.toContain('[VERIFICAÇÃO DE GRAVAÇÃO]');
    }
    if (root) fs.rmSync(root, { recursive: true, force: true });
});

async function noHorizontalScroll(page) {
    const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(widths.scroll, 'a página não rola para o lado').toBeLessThanOrEqual(widths.client + 1);
}

async function expectAccessible(page, context) {
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
    const results = await page.evaluate(async () => window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    }));
    const violations = results.violations
        .filter(violation => violation.impact === 'critical' || violation.impact === 'serious')
        .map(violation => ({ id: violation.id, impact: violation.impact, targets: violation.nodes.map(node => node.target.join(' ')) }));
    expect(violations, `${context}: ${JSON.stringify(violations, null, 2)}`).toEqual([]);
}

test('[UC-PRIMEIROUSO-005] instalação nova: primeiro acesso, assistente e Primeiros passos no celular e no computador', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${server.base}/primeiro-acesso`);
    await expect(page.getByRole('heading', { name: /Vamos configurar o IClass/ })).toBeVisible();
    await page.getByLabel('Seu nome').fill('Maria Diretora');
    await page.getByLabel(/Seu e-mail/).fill('maria@escola.com.br');
    await page.getByLabel('Senha', { exact: true }).fill('girassol-azul-2026');
    await page.getByLabel('Confirmar a senha').fill('girassol-azul-2026');
    // Licença de uso (A21b): sem a caixa marcada, a conta não é criada.
    await page.getByRole('button', { name: 'Criar minha conta' }).click();
    await expect(page.getByRole('alert')).toHaveText('Para continuar, leia e aceite a licença de uso do IClass.');
    await expect(page).toHaveURL(/\/primeiro-acesso$/);
    await expectAccessible(page, 'primeiro acesso com o aviso da licença');
    await page.getByRole('checkbox', { name: 'Li e aceito a licença de uso do IClass' }).check();
    await page.getByRole('button', { name: 'Criar minha conta' }).click();

    // Passo 1: instituição.
    await expect(page).toHaveURL(/\/bem-vindo$/);
    await expect(page.getByTestId('bem-vindo-passo')).toHaveText('Passo 1 de 4');
    await expect(page.getByLabel('Nome da instituição')).toHaveValue('');
    await noHorizontalScroll(page);
    await expectAccessible(page, 'passo 1');
    await page.getByLabel('Nome da instituição').fill('Escola Técnica Centro');
    await page.getByLabel('Sigla (opcional)').fill('ETC');
    await page.getByRole('button', { name: 'Continuar' }).click();

    // Passo 2: curso e turma, sem o curso de exemplo (o pacote não vem até a P-F3 ter "sim").
    await expect(page.getByTestId('bem-vindo-passo')).toHaveText('Passo 2 de 4');
    await expect(page.getByTestId('curso-exemplo')).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: /Deixar alunos se cadastrarem sozinhos/ })).not.toBeChecked();
    await page.getByLabel('Nome do curso').fill('Técnico em Informática');
    await page.getByLabel('Nome da turma').fill('1A');
    await noHorizontalScroll(page);
    await expectAccessible(page, 'passo 2');
    await page.getByRole('button', { name: 'Continuar' }).click();

    // Passo 3: atalhos; passo 4: endereço da sala e segurança.
    await expect(page.getByTestId('bem-vindo-passo')).toHaveText('Passo 3 de 4');
    await expect(page.getByRole('link', { name: /Cadastrar alunos/ })).toHaveAttribute('href', '/alunos');
    await noHorizontalScroll(page);
    await expectAccessible(page, 'passo 3');
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page.getByTestId('bem-vindo-passo')).toHaveText('Passo 4 de 4');
    await expect(page.getByRole('link', { name: /Escolher destino do backup/ })).toBeVisible();
    // O último passo também tem Pular este passo (A21 ajuste 1).
    await expect(page.getByRole('button', { name: 'Pular este passo' })).toBeVisible();
    await noHorizontalScroll(page);
    await expectAccessible(page, 'passo 4');
    await page.getByRole('button', { name: 'Concluir' }).click();

    // Dashboard com o cartão: instituição, curso e turma feitos; alunos pendentes.
    const card = page.getByTestId('primeiros-passos');
    await expect(card).toBeVisible();
    await expect(page).not.toHaveURL(/bem-vindo/);
    await expect(page.getByTestId('passo-escola')).toHaveAttribute('data-feito', 'sim');
    await expect(page.getByTestId('passo-curso')).toHaveAttribute('data-feito', 'sim');
    await expect(page.getByTestId('passo-turma')).toHaveAttribute('data-feito', 'sim');
    await expect(page.getByTestId('passo-alunos')).toHaveAttribute('data-feito', 'nao');
    await expect(page.getByTestId('passo-alunos').getByRole('link', { name: 'Abrir Alunos' })).toBeVisible();
    await noHorizontalScroll(page);
    await expectAccessible(page, 'Dashboard com Primeiros passos (375 px)');

    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(card).toBeVisible();
    await noHorizontalScroll(page);
    await expectAccessible(page, 'Dashboard com Primeiros passos (1280 px)');

    // Ocultar e mostrar de novo; depois de recarregar, o assistente não volta.
    await card.getByRole('button', { name: 'Ocultar' }).click();
    await expect(page.getByTestId('primeiros-passos-ocultos')).toBeVisible();
    await page.getByRole('button', { name: 'Mostrar de novo' }).click();
    await expect(page.getByTestId('primeiros-passos')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('primeiros-passos')).toBeVisible();
    await expect(page).not.toHaveURL(/bem-vindo/);
});

// [UC-LICENCA-001] A página pública das licenças (fase 3, A21b / P6-S10: OPS-21, CRIT-12):
// sem login, a licença do IClass e os avisos de terceiros, sem rolar para o lado no celular,
// e o link do Sobre o IClass (tela Sistema) leva até ela.
test('[UC-LICENCA-001] /licencas no celular e no computador, sem login, e o Sobre o IClass com a licença aceita', async ({ page }) => {
    test.setTimeout(60000);
    for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${server.base}/licencas`);
        await expect(page.getByRole('heading', { name: /Licenças do IClass/ })).toBeVisible();
        const text = page.getByTestId('licencas-texto');
        await expect(text).toContainText('LICENÇA DE USO DO IClass');
        await expect(text).toContainText('Versão desta licença: 1');
        await expect(text).toContainText('AVISOS DE TERCEIROS DO ICLASS');
        await noHorizontalScroll(page);
        await expectAccessible(page, `/licencas (${width} px)`);
    }
    // O administrador criado no primeiro teste: Sistema > Sobre o IClass mostra a licença.
    await page.goto(`${server.base}/login?mode=admin`);
    await page.getByLabel('E-mail', { exact: true }).fill('maria@escola.com.br');
    await page.getByLabel('Senha', { exact: true }).fill('girassol-azul-2026');
    await page.getByRole('button', { name: 'Entrar como instrutor' }).click();
    await expect(page).not.toHaveURL(/login/);
    await page.goto(`${server.base}/sistema`);
    await expect(page.getByText('Licenciado para').locator('xpath=following-sibling::*[1]')).toHaveText('Escola Técnica Centro');
    await expect(page.getByText('Licença de uso', { exact: true }).locator('xpath=following-sibling::*[1]')).toContainText('Aceita em');
    await page.getByRole('link', { name: 'Licenças' }).click();
    await expect(page).toHaveURL(/\/licencas$/);
});
