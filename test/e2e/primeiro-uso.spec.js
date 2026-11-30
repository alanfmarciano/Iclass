const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const proc = require('../backend/fixtures/server-process.js');

// [UC-PRIMEIROUSO-005] Instalação nova de ponta a ponta (fase 3, A21 / P6-S7: UXI-04,
// OPS-09): um servidor de verdade (TEST_MODE=0, pasta de dados vazia, processo próprio
// e não o servidor de demonstração da e2e), o primeiro acesso, o assistente /bem-vindo
// nos quatro passos e o cartão Primeiros passos no Dashboard, no celular (375 px) e no
// computador (1280 px).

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

test('[UC-PRIMEIROUSO-005] instalação nova: primeiro acesso, assistente e Primeiros passos no celular e no computador', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${server.base}/primeiro-acesso`);
    await expect(page.getByRole('heading', { name: /Vamos configurar o IClass/ })).toBeVisible();
    await page.getByLabel('Seu nome').fill('Maria Diretora');
    await page.getByLabel(/Seu e-mail/).fill('maria@escola.com.br');
    await page.getByLabel('Senha', { exact: true }).fill('girassol-azul-2026');
    await page.getByLabel('Confirmar a senha').fill('girassol-azul-2026');
    await page.getByRole('button', { name: 'Criar minha conta' }).click();

    // Passo 1: instituição.
    await expect(page).toHaveURL(/\/bem-vindo$/);
    await expect(page.getByTestId('bem-vindo-passo')).toHaveText('Passo 1 de 4');
    await expect(page.getByLabel('Nome da instituição')).toHaveValue('');
    await noHorizontalScroll(page);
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
    await page.getByRole('button', { name: 'Continuar' }).click();

    // Passo 3: atalhos; passo 4: endereço da sala e segurança.
    await expect(page.getByTestId('bem-vindo-passo')).toHaveText('Passo 3 de 4');
    await expect(page.getByRole('link', { name: /Cadastrar alunos/ })).toHaveAttribute('href', '/alunos');
    await noHorizontalScroll(page);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page.getByTestId('bem-vindo-passo')).toHaveText('Passo 4 de 4');
    await expect(page.getByRole('link', { name: /Escolher destino do backup/ })).toBeVisible();
    await noHorizontalScroll(page);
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

    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(card).toBeVisible();
    await noHorizontalScroll(page);

    // Ocultar e mostrar de novo; depois de recarregar, o assistente não volta.
    await card.getByRole('button', { name: 'Ocultar' }).click();
    await expect(page.getByTestId('primeiros-passos-ocultos')).toBeVisible();
    await page.getByRole('button', { name: 'Mostrar de novo' }).click();
    await expect(page.getByTestId('primeiros-passos')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('primeiros-passos')).toBeVisible();
    await expect(page).not.toHaveURL(/bem-vindo/);
});
