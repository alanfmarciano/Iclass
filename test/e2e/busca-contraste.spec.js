// Contraste do termo achado pela Busca do aluno (fase 4, F2a ajuste 2; contrato C-TOKENS do
// G2, ACS-07). A varredura das telas (acessibilidade-telas.spec.js) abre /aluno/busca sem
// termo, sem nenhum resultado na tela; aqui a busca tem resultado, com o termo marcado
// (mark.busca-marca) no título e no trecho em text-muted, e o leitor abre a apostila com o
// termo marcado no texto. Antes do ajuste, a marca herdava o text-muted do trecho: 3,92:1 no
// claro e 3,76:1 no escuro (15 nós de contraste por tema com "prova").
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes, descreverResultado } = require('./support/acessibilidade');

// "pratica" (sem acento) acha "Praticar" nas apostilas da demonstração (student-search.spec.js).
const TERMO = 'pratica';

async function entrarComoAluno(page) {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Aluno', exact: true }).first().click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
}

for (const largura of [1280, 375]) {
    test(`[UC-CONTRASTE-010] busca do aluno com resultado: termo marcado com contraste AA nos dois temas (${largura} px)`, async ({ page }) => {
        await page.setViewportSize({ width: largura, height: largura === 375 ? 812 : 800 });
        await entrarComoAluno(page);

        await page.goto(`/aluno/busca?q=${TERMO}`);
        const apostilas = page.getByRole('region', { name: 'Apostilas' });
        await expect(apostilas.locator('mark.busca-marca').first()).toBeVisible({ timeout: 15000 });
        // O trecho do resultado é text-muted; a marca dentro dele fica com a cor do texto.
        const cores = await page.evaluate(() => {
            const mark = document.querySelector('main section .text-muted mark.busca-marca');
            if (!mark) return null;
            return { marca: getComputedStyle(mark).color, texto: getComputedStyle(document.body).color };
        });
        expect(cores, 'termo marcado dentro do trecho do resultado').not.toBeNull();
        expect(cores.marca).toBe(cores.texto);

        for (const resultado of await auditarTemas(page, `Busca do aluno com "${TERMO}" a ${largura} px`, { incluir: ['main'] })) {
            expect(resultado.porRegra['color-contrast'] || 0, descreverResultado(resultado)).toBe(0);
            esperarSemViolacoes(resultado);
        }

        if (largura !== 375) return;
        // O leitor abre a apostila com o termo marcado no texto (e o trecho atual contornado).
        await apostilas.getByRole('link').first().click();
        await expect(page).toHaveURL(new RegExp(`busca=${TERMO}`));
        await expect(page.locator('article mark.busca-marca-atual')).toBeVisible({ timeout: 15000 });
        for (const resultado of await auditarTemas(page, `Leitor com "${TERMO}" marcado a ${largura} px`, { incluir: ['article'] })) {
            expect(resultado.porRegra['color-contrast'] || 0, descreverResultado(resultado)).toBe(0);
            esperarSemViolacoes(resultado);
        }
    });
}
