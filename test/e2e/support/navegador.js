// O que os casos de uso esperam do navegador dos testes (fase 4, J0).
//
// O playwright.config.js roda o Chromium completo (use.channel 'chromium', modo headless
// novo), que tem o leitor de PDF como o navegador dos alunos. O chromium-headless-shell (o
// padrão do Playwright sem o canal, ou uma config com executablePath apontando para ele) não
// tem: navigator.pdfViewerEnabled é false, o PDF no iframe e na aba nova vira download e o
// caso reprovaria mais à frente com um tempo esgotado sem explicação. Por isso o spec que
// depende do leitor confere logo no começo e reprova dizendo o que fazer.
const { expect } = require('@playwright/test');

async function exigirLeitorDePdf(page) {
    const navegador = await page.evaluate(() => ({ leitorDePdf: navigator.pdfViewerEnabled === true, agente: navigator.userAgent }));
    expect(navegador.leitorDePdf, [
        'Este caso precisa do leitor de PDF do navegador, e o Chromium destes testes não tem (navigator.pdfViewerEnabled é false).',
        `Navegador: ${page.context().browser().version()} (${navegador.agente}).`,
        'O chromium-headless-shell não traz o leitor de PDF: rode com o Chromium completo, use.channel \'chromium\' no playwright.config.js',
        '(npx playwright install chromium) ou, numa config própria, launchOptions.executablePath apontando para o Chromium completo.',
    ].join('\n')).toBe(true);
}

module.exports = { exigirLeitorDePdf };
