const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
    testDir: './test/e2e',
    timeout: 30000,
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    // Os cenários usam o mesmo servidor e a mesma base temporária; não podem alterar o seed em paralelo.
    workers: 1,
    outputDir: 'test-results/playwright',
    reporter: [
        ['line'],
        ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ],
    expect: {
        toHaveScreenshot: { animations: 'disabled', maxDiffPixelRatio: 0.01 },
    },
    // Referências visuais só do Linux (fase 4, AG29 = G5-S9a; ENG-13, decisão D8 e contrato K7
    // do G5). Uma imagem por nome, sem a plataforma no nome do arquivo: a fonte e a suavização
    // mudam entre Windows, a nuvem e o ubuntu do GitHub, e só o contêiner fixo do Playwright dá
    // referência estável. Quem grava as imagens é só o workflow .github/workflows/visual.yml
    // (disparo manual com atualizar=true, --update-snapshots=all); ninguém faz commit de imagem
    // gerada na própria máquina, por isso nenhuma imagem que falta é gravada aqui
    // (updateSnapshots 'none': a falta reprova). No Windows a comparação de imagem não roda
    // (ignoreSnapshots): o visual-layout confere o resto da tela; o test/run-module.js também
    // passa --ignore-snapshots e avisa. Conferido por test/backend/visual-config.test.js.
    snapshotPathTemplate: '{testDir}/{testFilePath}-snapshots/{arg}-linux{ext}',
    updateSnapshots: 'none',
    ignoreSnapshots: process.platform === 'win32',
    use: {
        // Chromium completo no modo headless novo, o mesmo navegador dos alunos e do professor
        // (fase 4, J0). Sem o canal, o Playwright roda sem interface no chromium-headless-shell,
        // que não tem leitor de PDF (navigator.pdfViewerEnabled false): o PDF no iframe e na aba
        // nova vira download, e os casos do PDF (leitor-materiais, acessibilidade-helper)
        // reprovavam no GitHub e no Windows. O `npx playwright install chromium` baixa este
        // navegador; o ci.yml usa --no-shell porque o headless shell não é usado. As referências
        // -linux do visual.yml também saem dele: trocar o canal pede gerar as imagens de novo.
        // Conferido por test/backend/visual-config.test.js.
        channel: 'chromium',
        baseURL: 'http://127.0.0.1:3132',
        locale: 'pt-BR',
        timezoneId: 'America/Sao_Paulo',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    webServer: {
        command: 'node test/e2e/start-test-server.js',
        url: 'http://127.0.0.1:3132/api/test-mode',
        reuseExistingServer: false,
        timeout: 60000,
    },
});
