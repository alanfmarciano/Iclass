// Helper único do axe (fase 4, AG23a; ACS-20, contrato K2 do G5): este spec mostra o
// helper test/e2e/support/acessibilidade.js funcionando no /login de verdade (com a CSP do
// IClass ligada) e numa tela de teste montada aqui, onde se sabe de antemão o que o axe
// tem de achar. Spec novo com axe usa só este helper; nenhum copia um expectNoWcagViolations.
const { test, expect } = require('@playwright/test');
const {
    auditarTela,
    auditarTemas,
    esperarSemViolacoes,
    descreverResultado,
    LIMITE_INCOMPLETO_CONTRASTE,
} = require('./support/acessibilidade');

// Dívida de contraste do /login no tema claro, medida com o fundo neutralizado em 30/11/2026
// (texto "subtle" sobre os cartões de vidro e o selo verde). A correção é do F2a (tokens de
// contraste, G2); aqui a contagem só reprova se subir. O tema escuro não tem dívida.
const DIVIDA_CONTRASTE_LOGIN_CLARO = { 1280: 8, 375: 1 };

async function estadoVisual(page) {
    return page.evaluate(() => ({
        tema: document.documentElement.getAttribute('data-theme'),
        fundo: getComputedStyle(document.body).backgroundImage,
        folhasAdotadas: document.adoptedStyleSheets.length,
        estiloNeutralizar: !!document.getElementById('iclass-a11y-neutralizar'),
    }));
}

function conferirLogin(resultado, largura) {
    expect(resultado.neutralizado).toBe(true);
    expect(resultado.url).toBe('/login');
    expect(resultado.largura).toBe(largura);
    // O axe mediu o contraste de verdade: há nós aprovados e quase nenhum incompleto.
    expect(resultado.contraste.medidos, descreverResultado(resultado)).toBeGreaterThan(10);
    expect(resultado.contraste.aprovados, descreverResultado(resultado)).toBeGreaterThan(resultado.contraste.incompletos);
    const divida = resultado.tema === 'claro' ? DIVIDA_CONTRASTE_LOGIN_CLARO[largura] : 0;
    expect(resultado.porRegra['color-contrast'] || 0, `Contraste acima da dívida em ${descreverResultado(resultado)}`)
        .toBeLessThanOrEqual(divida);
    // Fora o contraste (dívida acima), nenhuma regra WCAG A/AA pode falhar, e o falso verde
    // de contraste reprova.
    esperarSemViolacoes(resultado, { ignorar: ['color-contrast'] });
}

test('[UC-ACESSIBILIDADE-001] auditarTela mede o contraste do login nos temas claro e escuro e devolve a tela como estava', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Acesse sua conta' })).toBeVisible();
    const antes = await estadoVisual(page);
    // O fundo do login é o gradiente que esconde o contraste do axe (ACS-20).
    expect(antes.fundo).toContain('gradient');

    const resultados = await auditarTemas(page, 'Login');
    expect(resultados.map(r => r.tema)).toEqual(['claro', 'escuro']);
    // O tema veio da preferência do sistema (modo "auto" da identidade visual), sem forçar.
    expect(resultados.map(r => r.temaForcado)).toEqual([false, false]);
    for (const resultado of resultados) conferirLogin(resultado, 1280);
    expect(resultados[1].violacoes, descreverResultado(resultados[1])).toEqual([]);

    // Depois da auditoria a tela volta ao tema e ao visual do começo (sem a folha de neutralizar).
    expect(await estadoVisual(page)).toEqual(antes);
    expect(page.viewportSize()).toEqual({ width: 1280, height: 800 });
    await expect(page.getByRole('heading', { name: 'Acesse sua conta' })).toBeVisible();

    // No celular (375 px), tema claro: mesmo critério.
    await page.setViewportSize({ width: 375, height: 800 });
    const celular = await auditarTela(page, 'Login a 375 px', { tema: 'claro' });
    expect(celular.tema).toBe('claro');
    conferirLogin(celular, 375);
});

test('[UC-ACESSIBILIDADE-001] sem neutralizar o fundo o contraste do login fica incompleto e o helper acusa o falso verde', async ({ page }) => {
    await page.goto('/login');
    // É o que os helpers copiados nos specs antigos faziam: axe direto sobre o gradiente.
    const cru = await auditarTela(page, 'Login sem neutralizar', { neutralizar: false, tema: 'claro' });
    expect(cru.neutralizado).toBe(false);
    // Nenhuma violação de contraste aparece porque o axe não conseguiu medir...
    expect(cru.porRegra['color-contrast'] || 0).toBe(0);
    // ...e a maior parte dos nós de contraste ficou "incompleta" pelo gradiente do fundo.
    expect(cru.contraste.fracaoIncompleta, descreverResultado(cru)).toBeGreaterThan(LIMITE_INCOMPLETO_CONTRASTE);
    expect(cru.contraste.motivosIncompletos.bgGradient || 0).toBeGreaterThan(0);
    expect(() => esperarSemViolacoes(cru, { ignorar: ['color-contrast'] })).toThrow(/Falso verde/);

    // Com a neutralização (padrão), a mesma tela tem o contraste medido.
    const medido = await auditarTela(page, 'Login neutralizado', { tema: 'claro' });
    expect(medido.contraste.fracaoIncompleta, descreverResultado(medido)).toBeLessThanOrEqual(LIMITE_INCOMPLETO_CONTRASTE);
    expect(medido.contraste.aprovados).toBeGreaterThan(cru.contraste.aprovados);
});

// Tela de teste: texto cinza-claro sobre fundo em gradiente claro e debaixo de uma camada
// ::before (como a grade do .app-canvas), contraste ruim que os dois escondem do axe; um
// botão só com ícone e sem nome; e uma animação de entrada.
const TELA_DE_TESTE = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Tela de teste do helper</title>
<style>
  body { margin: 0; padding: 24px; font: 16px/1.5 sans-serif; color: #111; background: #fff linear-gradient(135deg, #ffffff, #eef1f5); }
  .fraco { color: #b8b8b8; }
  .entra { animation: entra 30s linear infinite; }
  @keyframes entra { from { opacity: 0.1; } to { opacity: 1; } }
  .grade { position: relative; }
  .grade::before { content: ''; position: absolute; inset: 0; background-color: rgba(255, 255, 255, 0.35); pointer-events: none; }
</style></head>
<body><main>
  <h1>Tela de teste</h1>
  <div class="grade"><p class="fraco" id="fraco">Texto claro demais sobre fundo claro.</p></div>
  <p>Texto que dá para ler.</p>
  <button type="button" class="entra" id="sem-nome"><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" /></svg></button>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela devolve o resultado por regra e esperarSemViolacoes reprova só o que não foi ignorado', async ({ page }) => {
    await page.setContent(TELA_DE_TESTE);

    const cru = await auditarTela(page, 'Tela de teste sem neutralizar', { neutralizar: false });
    expect(cru.porRegra['color-contrast'] || 0).toBe(0);
    expect(cru.contraste.motivosIncompletos.bgGradient || 0).toBeGreaterThan(0);

    const resultado = await auditarTela(page, 'Tela de teste');
    expect(resultado.tema).toBeNull();
    expect(resultado.porRegra).toEqual({ 'button-name': 1, 'color-contrast': 1 });
    expect(resultado.violacoes.map(v => v.id)).toEqual(['button-name', 'color-contrast']);
    const contraste = resultado.violacoes.find(v => v.id === 'color-contrast');
    expect(contraste.alvos).toEqual(['#fraco']);
    expect(contraste.impacto).toBe('serious');
    expect(resultado.contraste.incompletos).toBe(0);
    expect(resultado.versaoAxe).toMatch(/^\d+\.\d+\.\d+/);

    expect(() => esperarSemViolacoes(resultado)).toThrow(/button-name/);
    expect(() => esperarSemViolacoes(resultado, { ignorar: ['color-contrast'] })).toThrow(/#sem-nome/);
    expect(() => esperarSemViolacoes(resultado, { ignorar: ['color-contrast', 'button-name'] })).not.toThrow();

    // excluir tira uma região da auditoria; incluir limita a ela.
    const semBotao = await auditarTela(page, 'Tela de teste sem o botão', { excluir: ['#sem-nome'] });
    expect(semBotao.porRegra).toEqual({ 'color-contrast': 1 });
    const soBotao = await auditarTela(page, 'Só o botão', { incluir: ['#sem-nome'] });
    expect(soBotao.porRegra).toEqual({ 'button-name': 1 });

    // A neutralização sai depois de cada auditoria: o gradiente e a animação continuam lá.
    const depois = await page.evaluate(() => ({
        fundo: getComputedStyle(document.body).backgroundImage,
        animacao: getComputedStyle(document.getElementById('sem-nome')).animationName,
        folhasAdotadas: document.adoptedStyleSheets.length,
    }));
    expect(depois).toEqual({ fundo: expect.stringContaining('linear-gradient'), animacao: 'entra', folhasAdotadas: 0 });
});

// Tela que rola por dentro, como o painel e o portal do aluno (o <main> tem overflow e a
// página não rola): o texto fraco fica abaixo da dobra.
const TELA_QUE_ROLA = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Tela que rola por dentro</title>
<style>
  html, body { height: 100%; margin: 0; }
  body { display: flex; font: 16px/1.5 sans-serif; color: #111; background: #fff; }
  main { flex: 1; overflow-y: auto; padding: 16px; }
  .bloco { height: 500px; }
  .fraco { color: #b8b8b8; }
</style></head>
<body><main>
  <h1>Tela que rola por dentro</h1>
  <div class="bloco">Começo da tela.</div>
  <div class="bloco">Meio da tela.</div>
  <p class="fraco" id="fim">Texto claro demais no fim da tela.</p>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela mede o contraste abaixo da dobra de uma tela que rola por dentro e devolve a janela e a rolagem', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.setContent(TELA_QUE_ROLA);
    await page.locator('main').evaluate(main => { main.scrollTop = 150; });

    // Sem crescer a janela, o texto abaixo da dobra fica "parcialmente encoberto" e o
    // contraste dele não é medido.
    const naDobra = await auditarTela(page, 'Tela que rola, só a dobra', { expandir: false });
    expect(naDobra.alturaAuditada).toBe(720);
    expect(naDobra.porRegra['color-contrast'] || 0).toBe(0);
    expect(naDobra.contraste.motivosIncompletos.elmPartiallyObscured || 0, descreverResultado(naDobra)).toBeGreaterThan(0);

    const inteira = await auditarTela(page, 'Tela que rola');
    expect(inteira.alturaAuditada).toBeGreaterThan(720);
    expect(inteira.largura).toBe(1280);
    expect(inteira.porRegra).toEqual({ 'color-contrast': 1 });
    expect(inteira.violacoes[0].alvos).toEqual(['#fim']);
    expect(inteira.contraste.incompletos, descreverResultado(inteira)).toBe(0);

    // A janela e a rolagem voltam como estavam.
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });
    expect(await page.locator('main').evaluate(main => main.scrollTop)).toBe(150);
});
