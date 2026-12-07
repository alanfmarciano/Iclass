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
    ligarNeutralizacao,
    desligarNeutralizacao,
    LIMITE_INCOMPLETO_CONTRASTE,
} = require('./support/acessibilidade');
const { exigirLeitorDePdf } = require('./support/navegador');

// Dívida de contraste do /login no tema claro, medida com o fundo neutralizado em 30/11/2026
// (texto "subtle" sobre os cartões de vidro e o selo verde): era 8 a 1280 px e 1 a 375 px,
// zerada pelos tokens de contraste do F2a (C-TOKENS); a contagem só reprova se subir. O
// tema escuro não tem dívida.
const DIVIDA_CONTRASTE_LOGIN_CLARO = { 1280: 0, 375: 0 };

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
  .faixa { overflow-x: auto; }
  .faixa > div { width: calc(100% + 24px); animation: alarga 2s both; }
  @keyframes alarga { from { width: 50%; } }
</style></head>
<body><main>
  <h1>Tela que rola por dentro</h1>
  <div class="faixa" id="faixa" tabindex="0" role="region" aria-label="Faixa um pouco mais larga"><div>Faixa um pouco mais larga que a tela.</div></div>
  <div class="bloco">Começo da tela.</div>
  <div class="bloco">Meio da tela.</div>
  <p class="fraco" id="fim">Texto claro demais no fim da tela.</p>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela mede o contraste abaixo da dobra de uma tela que rola por dentro e devolve a janela e a rolagem', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.setContent(TELA_QUE_ROLA);
    await page.locator('main').evaluate(main => { main.scrollTop = 150; });
    // A faixa rolada até o fim, depois da animação de entrada que a alarga (como a .app-enter):
    // se a auditoria recomeçasse a animação, a faixa voltaria estreita por um instante e o
    // navegador cortaria o scrollLeft dela.
    const faixa = page.locator('#faixa');
    await expect.poll(() => faixa.evaluate(regiao => regiao.getAnimations({ subtree: true }).every(a => a.playState === 'finished'))).toBe(true);
    const fimDaFaixa = await faixa.evaluate(regiao => {
        regiao.scrollLeft = regiao.scrollWidth;
        return regiao.scrollLeft;
    });
    expect(fimDaFaixa).toBeGreaterThan(0);

    // Sem crescer a janela (e sem rolar o <main> por partes, que o helper faz nas caixas de
    // altura fixa), o texto abaixo da dobra fica "parcialmente encoberto" e o contraste dele
    // não é medido.
    const naDobra = await auditarTela(page, 'Tela que rola, só a dobra', { expandir: false, rolarVertical: false });
    expect(naDobra.alturaAuditada).toBe(720);
    expect(naDobra.porRegra['color-contrast'] || 0).toBe(0);
    expect(naDobra.contraste.motivosIncompletos.elmPartiallyObscured || 0, descreverResultado(naDobra)).toBeGreaterThan(0);

    // Sem crescer a janela, mas rolando o <main> por partes, o texto de baixo também é medido.
    const rolandoOMain = await auditarTela(page, 'Tela que rola, rolando o main por partes', { expandir: false });
    expect(rolandoOMain.alturaAuditada).toBe(720);
    expect(rolandoOMain.porRegra, descreverResultado(rolandoOMain)).toEqual({ 'color-contrast': 1 });
    expect(rolandoOMain.contraste.rolagemVertical.regioes).toBeGreaterThanOrEqual(1);
    expect(await page.locator('main').evaluate(main => main.scrollTop)).toBe(150);

    const inteira = await auditarTela(page, 'Tela que rola');
    expect(inteira.alturaAuditada).toBeGreaterThan(720);
    expect(inteira.largura).toBe(1280);
    expect(inteira.porRegra).toEqual({ 'color-contrast': 1 });
    expect(inteira.violacoes[0].alvos).toEqual(['#fim']);
    expect(inteira.contraste.incompletos, descreverResultado(inteira)).toBe(0);

    // A janela e a rolagem voltam como estavam, nos dois sentidos.
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });
    expect(await page.locator('main').evaluate(main => main.scrollTop)).toBe(150);
    expect(await faixa.evaluate(regiao => regiao.scrollLeft)).toBe(fimDaFaixa);
});

// Tela em movimento: o que a neutralização tira além do fundo. Texto escuro que ainda está
// aparecendo (opacidade animada, como o .app-enter), texto que está escurecendo devagar
// (transição de cor, como na troca de tema), texto claro que ainda está entrando de fora do
// cartão escuro (translate animado, como o da entrada) e um cartão de vidro (backdrop-filter).
// Parado, tudo tem contraste bom. O transform parado não é movimento: a gaveta fechada fica
// fora da tela (como a barra lateral do celular, -translate-x-full) e o aviso centralizado
// (-translate-x-1/2) fica no lugar durante a auditoria.
const TELA_EM_MOVIMENTO = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Tela em movimento</title>
<style>
  body { margin: 0; padding: 24px; font: 16px/1.5 sans-serif; color: #111; background: #fff; }
  .surge { animation: surge 60s linear both; }
  @keyframes surge { from { opacity: 0.15; } to { opacity: 1; } }
  #transicao { color: #e0e0e0; transition: color 60s linear; }
  #transicao.escuro { color: #111; }
  .cartao-escuro { background: #111; color: #fff; padding: 8px; height: 40px; }
  #movido { display: inline-block; animation: entra-de-baixo 60s linear both; }
  @keyframes entra-de-baixo { from { transform: translateY(80px); } to { transform: none; } }
  #gaveta { position: fixed; top: 0; left: 0; width: 200px; height: 100%; background: #fff; transform: translateX(-100%); }
  #aviso { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); background: #111; color: #fff; padding: 8px; }
  .vidro { background: rgba(17, 17, 17, 0.9); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); color: #fff; padding: 8px; margin-top: 100px; }
</style></head>
<body><main>
  <h1>Tela em movimento</h1>
  <p id="animado" class="surge">Texto escuro que ainda está aparecendo.</p>
  <p id="transicao">Texto que está escurecendo devagar.</p>
  <div class="cartao-escuro"><span id="movido">Texto claro deslocado para fora do cartão.</span></div>
  <div class="vidro" id="vidro"><p>Texto claro no vidro escuro.</p></div>
</main>
<aside id="gaveta" inert aria-hidden="true">Menu fechado</aside>
<div id="aviso" role="status">Aviso no meio da tela</div>
</body></html>`;

async function estiloEmMovimento(page) {
    return page.evaluate(() => {
        const estilo = id => getComputedStyle(document.getElementById(id));
        return {
            animacao: estilo('animado').animationName,
            transicao: estilo('transicao').transitionDuration,
            deslocamento: estilo('movido').transform,
            // No Chromium o -webkit-backdrop-filter é só outro nome do backdrop-filter.
            vidro: estilo('vidro').backdropFilter,
            // Transform parado: o lugar de verdade na tela.
            gavetaDireita: Math.round(document.getElementById('gaveta').getBoundingClientRect().right),
            avisoEsquerda: Math.round(document.getElementById('aviso').getBoundingClientRect().left),
        };
    });
}

test('[UC-ACESSIBILIDADE-001] auditarTela neutraliza animação, transição, deslocamento animado e vidro, que mudam as cores que o axe lê, e deixa o transform parado no lugar', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent(TELA_EM_MOVIMENTO);
    // A transição começa agora e leva 60 s: durante a auditoria a cor está no meio do caminho.
    await page.evaluate(() => {
        const paragrafo = document.getElementById('transicao');
        void paragrafo.offsetWidth;
        paragrafo.classList.add('escuro');
    });

    // Sem neutralizar, o axe lê a cor do meio da animação e da transição e acusa contraste que
    // não existe; o texto que ainda está entrando fica sobre o fundo branco e não tem medida.
    const cru = await auditarTela(page, 'Tela em movimento sem neutralizar', { neutralizar: false });
    const contrasteCru = cru.violacoes.find(v => v.id === 'color-contrast');
    expect(contrasteCru && contrasteCru.alvos, descreverResultado(cru)).toEqual(['#animado', '#transicao']);
    const incompletoCru = cru.incompletos.find(v => v.id === 'color-contrast');
    expect(incompletoCru && incompletoCru.alvos, descreverResultado(cru)).toEqual(['#movido']);

    // Com a neutralização (padrão), a tela parada: tudo medido e aprovado.
    const medido = await auditarTela(page, 'Tela em movimento');
    expect(medido.violacoes, descreverResultado(medido)).toEqual([]);
    expect(medido.contraste.incompletos, descreverResultado(medido)).toBe(0);
    // Os cinco textos da página e o do aviso; a gaveta é inert e fica de fora.
    expect(medido.contraste.aprovados, descreverResultado(medido)).toBe(6);

    // Cada propriedade sai durante a auditoria (o backdrop-filter não muda o cálculo do axe
    // 4.12, que só lê background-color, mas a tela auditada fica sem o desfoque) e volta depois.
    // O transform parado fica: a gaveta continua fora da tela e o aviso no meio dela.
    const emMovimento = await estiloEmMovimento(page);
    expect(emMovimento.gavetaDireita).toBe(0);
    expect(emMovimento.avisoEsquerda).toBeLessThan(640);
    await ligarNeutralizacao(page);
    expect(await estiloEmMovimento(page)).toEqual({
        animacao: 'none',
        transicao: '0s',
        deslocamento: 'none',
        vidro: 'none',
        gavetaDireita: 0,
        avisoEsquerda: emMovimento.avisoEsquerda,
    });
    await desligarNeutralizacao(page);
    expect(await estiloEmMovimento(page)).toEqual({
        animacao: 'surge',
        transicao: '60s',
        deslocamento: expect.stringMatching(/^matrix\(/),
        vidro: 'blur(8px)',
        gavetaDireita: 0,
        avisoEsquerda: emMovimento.avisoEsquerda,
    });
});

// Tabela larga no celular: rola de lado dentro de uma região com overflow-x (como a tabela de
// Alunos, o Monitor e Resultados a 375 px). Só uma célula, na última coluna, fora da parte
// visível, tem contraste ruim.
const COLUNAS_TABELA_LARGA = 8;
const linhaDaTabelaLarga = linha => Array.from({ length: COLUNAS_TABELA_LARGA }, (_, indice) => (
    linha === 1 && indice === COLUNAS_TABELA_LARGA - 1
        ? '<td class="fraco" id="fraco-direita">Texto claro demais</td>'
        : `<td>Linha ${linha}, coluna ${indice + 1}</td>`
)).join('');
const TELA_COM_TABELA_LARGA = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Tabela larga</title>
<style>
  body { margin: 0; padding: 16px; font: 16px/1.5 sans-serif; color: #111; background: #fff; }
  .cartao { background: #fff; border: 1px solid #767676; border-radius: 8px; }
  .rolagem { overflow-x: auto; }
  table { border-collapse: collapse; }
  td { padding: 8px 16px; white-space: nowrap; }
  .fraco { color: #b8b8b8; }
</style></head>
<body><main>
  <h1>Tabela larga</h1>
  <div class="cartao"><div class="rolagem" id="rolagem" tabindex="0" role="region" aria-label="Tabela larga">
    <table><tbody>${[1, 2, 3, 4].map(linha => `<tr>${linhaDaTabelaLarga(linha)}</tr>`).join('')}</tbody></table>
  </div></div>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela rola por partes a tabela larga do celular e mede o contraste do que fica fora da parte visível', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.setContent(TELA_COM_TABELA_LARGA);
    const rolagem = page.locator('#rolagem');
    await rolagem.evaluate(regiao => { regiao.scrollLeft = 40; });
    expect(await rolagem.evaluate(regiao => regiao.scrollWidth > regiao.clientWidth * 2)).toBe(true);

    // Sem rolar de lado, o que está fora da parte visível fica "parcialmente encoberto": a
    // célula ruim passa sem violação e o helper acusa o falso verde.
    const soVisivel = await auditarTela(page, 'Tabela larga, só a parte visível', { rolarLateral: false });
    expect(soVisivel.porRegra['color-contrast'] || 0).toBe(0);
    expect(soVisivel.contraste.motivosIncompletos.elmPartiallyObscured || 0, descreverResultado(soVisivel)).toBeGreaterThan(0);
    expect(soVisivel.contraste.fracaoIncompleta).toBeGreaterThan(LIMITE_INCOMPLETO_CONTRASTE);
    expect(soVisivel.contraste.rolagemLateral).toEqual({ regioes: 0, posicoes: 0, aprovados: 0, violacoes: 0 });
    expect(() => esperarSemViolacoes(soVisivel, { ignorar: ['color-contrast'] })).toThrow(/Falso verde/);

    // Rolando por partes (padrão): toda célula medida, a ruim como violação, na mesma largura.
    const inteira = await auditarTela(page, 'Tabela larga');
    expect(inteira.largura).toBe(375);
    expect(inteira.porRegra, descreverResultado(inteira)).toEqual({ 'color-contrast': 1 });
    expect(inteira.violacoes[0].alvos).toEqual(['#fraco-direita']);
    expect(inteira.contraste.incompletos, descreverResultado(inteira)).toBe(0);
    expect(inteira.contraste.aprovados).toBe(soVisivel.contraste.aprovados + soVisivel.contraste.incompletos - 1);
    expect(inteira.contraste.rolagemLateral).toMatchObject({ regioes: 1, violacoes: 1 });
    expect(inteira.contraste.rolagemLateral.posicoes).toBeGreaterThan(1);
    expect(descreverResultado(inteira)).toContain('rolagem lateral: 1 região');
    expect(() => esperarSemViolacoes(inteira, { ignorar: ['color-contrast'] })).not.toThrow();

    // A rolagem lateral volta ao ponto em que estava.
    expect(await rolagem.evaluate(regiao => regiao.scrollLeft)).toBe(40);
});

// Caixa de altura fixa que rola por dentro na vertical (como o texto do documento na
// Privacidade, numa caixa de 36rem): a janela que cresce não muda a altura dela, e o que está
// abaixo da parte visível ficava "parcialmente encoberto". Só um parágrafo, perto do fim da
// caixa, tem contraste ruim (achado da varredura das telas do AG23 no /lgpd a 375 px).
const TELA_COM_CAIXA_ALTA = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Caixa com rolagem</title>
<style>
  body { margin: 0; padding: 16px; font: 16px/1.5 sans-serif; color: #111; background: #fff; }
  .caixa { max-height: 240px; overflow-y: auto; border: 1px solid #767676; padding: 8px; }
  .fraco { color: #b8b8b8; }
</style></head>
<body><main>
  <h1>Documento</h1>
  <div class="caixa" id="caixa" tabindex="0" role="region" aria-label="Texto do documento">
    ${Array.from({ length: 30 }, (_, indice) => (indice === 27
        ? '<p class="fraco" id="fraco-embaixo">Parágrafo claro demais</p>'
        : `<p>Parágrafo ${indice + 1} do documento.</p>`)).join('')}
  </div>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela rola por partes a caixa de altura fixa que rola por dentro e mede o contraste do que fica abaixo da parte visível', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.setContent(TELA_COM_CAIXA_ALTA);
    const caixa = page.locator('#caixa');
    await caixa.evaluate(regiao => { regiao.scrollTop = 30; });
    expect(await caixa.evaluate(regiao => regiao.scrollHeight > regiao.clientHeight * 3)).toBe(true);

    // Sem rolar a caixa, o que está abaixo da parte visível dela fica "parcialmente
    // encoberto" (a janela crescer não adianta): o parágrafo ruim passa e o helper acusa o
    // falso verde.
    const soVisivel = await auditarTela(page, 'Caixa alta, só a parte visível', { rolarVertical: false });
    expect(soVisivel.porRegra['color-contrast'] || 0).toBe(0);
    expect(soVisivel.contraste.motivosIncompletos.elmPartiallyObscured || 0, descreverResultado(soVisivel)).toBeGreaterThan(0);
    expect(soVisivel.contraste.fracaoIncompleta).toBeGreaterThan(LIMITE_INCOMPLETO_CONTRASTE);
    expect(soVisivel.contraste.rolagemVertical).toEqual({ regioes: 0, posicoes: 0, aprovados: 0, violacoes: 0 });

    // Rolando por partes (padrão): todo parágrafo medido, o ruim como violação.
    const inteira = await auditarTela(page, 'Caixa alta');
    expect(inteira.largura).toBe(375);
    expect(inteira.porRegra, descreverResultado(inteira)).toEqual({ 'color-contrast': 1 });
    expect(inteira.violacoes[0].alvos).toEqual(['#fraco-embaixo']);
    expect(inteira.contraste.incompletos, descreverResultado(inteira)).toBe(0);
    expect(inteira.contraste.rolagemVertical).toMatchObject({ regioes: 1, violacoes: 1 });
    expect(inteira.contraste.rolagemVertical.posicoes).toBeGreaterThan(1);
    expect(inteira.contraste.rolagemLateral).toEqual({ regioes: 0, posicoes: 0, aprovados: 0, violacoes: 0 });
    expect(descreverResultado(inteira)).toContain('rolagem vertical: 1 região');

    // A rolagem da caixa volta ao ponto em que estava.
    expect(await caixa.evaluate(regiao => regiao.scrollTop)).toBe(30);
});

// Fundo só de gradiente, sem background-color (como o avatar da barra de cima, com
// bg-gradient-to-br from-primary to-primary-hover, e o .premium-card): zerar o gradiente
// deixaria o elemento sem fundo, e o axe mediria o texto contra o fundo do pai. Na barra
// clara, o avatar (texto preto sobre vermelho, 5,6:1 numa ponta e 4,3:1 na outra) passaria
// sem violação; na barra escura, o selo azul-escuro de texto branco viraria violação.
const TELA_COM_GRADIENTES = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Gradientes</title>
<style>
  body { margin: 0; padding: 16px; font: 16px/1.5 sans-serif; color: #111; background: #fff; }
  .barra { display: flex; gap: 12px; align-items: center; padding: 12px; }
  .barra-clara { background: rgba(255, 255, 255, 0.78); }
  .barra-escura { background: rgb(17, 20, 28); color: #fff; }
  .avatar { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 12px; color: #000; font-size: 14px; background-image: linear-gradient(to bottom right, #ef4444, #ce3a3a); }
  .selo { padding: 4px 8px; border-radius: 8px; color: #fff; background-image: linear-gradient(90deg, #1e3a8a, #1e40af); }
  .veu { padding: 4px 8px; color: #fff; background-image: linear-gradient(rgba(0, 0, 0, 0.6), rgba(0, 0, 0, 0.8)); }
  .brilho { padding: 4px 8px; color: #111; background-image: radial-gradient(circle at 100% 0%, rgba(239, 68, 68, 0.12), transparent 200px); }
  .com-estilo { color: #fff; background-image: linear-gradient(#1e3a8a, #1e40af); }
</style></head>
<body><main>
  <h1>Gradientes</h1>
  <div class="barra barra-clara">
    <span class="avatar" id="avatar-claro">PP</span>
    <span class="selo" id="selo-claro">Selo escuro</span>
    <span class="veu" id="veu-claro">Texto no véu escuro</span>
    <span class="brilho" id="brilho-claro">Texto com brilho no canto</span>
  </div>
  <div class="barra barra-escura">
    <span class="avatar" id="avatar-escuro">PP</span>
    <span class="selo" id="selo-escuro">Selo escuro</span>
  </div>
  <p class="com-estilo" id="com-estilo" style="background-color: rgb(255, 255, 255)">Fundo próprio e gradiente</p>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela mede o texto sobre um fundo só de gradiente contra a pior cor do gradiente, e não contra o fundo do pai', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent(TELA_COM_GRADIENTES);

    // Sem neutralizar, o axe não mede texto sobre gradiente (fica incompleto).
    const cru = await auditarTela(page, 'Gradientes sem neutralizar', { neutralizar: false });
    const incompletoCru = cru.incompletos.find(v => v.id === 'color-contrast');
    expect(incompletoCru && incompletoCru.alvos, descreverResultado(cru)).toEqual(expect.arrayContaining(['#avatar-claro', '#avatar-escuro', '#selo-claro', '#selo-escuro']));
    expect(cru.contraste.motivosIncompletos.bgGradient || 0).toBeGreaterThan(0);

    // Neutralizado: o avatar é violação nas duas barras (4,3:1 na ponta escura do
    // gradiente), o selo e o véu escuros passam nas duas, o brilho que some no transparente
    // é enfeite e o texto dele é medido contra o fundo de baixo.
    const resultado = await auditarTela(page, 'Gradientes');
    expect(resultado.porRegra, descreverResultado(resultado)).toEqual({ 'color-contrast': 2 });
    expect(resultado.violacoes[0].alvos).toEqual(['#avatar-claro', '#avatar-escuro']);
    expect(resultado.contraste.incompletos, descreverResultado(resultado)).toBe(0);

    // Durante a neutralização o fundo sólido é a ponta de pior contraste (no véu, a parada
    // mais clara misturada ao branco de trás; o brilho fica sem fundo); depois, nada fica no
    // atributo style (e o fundo próprio que já estava no style continua).
    await ligarNeutralizacao(page);
    const durante = await page.evaluate(() => ['avatar-claro', 'selo-escuro', 'veu-claro', 'brilho-claro', 'com-estilo']
        .map(id => getComputedStyle(document.getElementById(id)).backgroundColor));
    await desligarNeutralizacao(page);
    expect(durante).toEqual(['rgb(206, 58, 58)', 'rgb(30, 64, 175)', 'rgb(102, 102, 102)', 'rgba(0, 0, 0, 0)', 'rgb(30, 64, 175)']);
    const depois = await page.evaluate(() => ['avatar-claro', 'selo-escuro', 'veu-claro', 'brilho-claro', 'com-estilo']
        .map(id => document.getElementById(id).getAttribute('style')));
    expect(depois).toEqual([null, null, null, null, 'background-color: rgb(255, 255, 255);']);
});

// Conteúdo em iframe (a Biblioteca do aluno, simuladores de material): o axe entra no
// quadro, o fundo de lá também é neutralizado, e um quadro que não aceita script aparece em
// quadros.naoAuditados.
const PAGINA_DO_QUADRO = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Material</title>
<style>body { margin: 0; padding: 8px; font: 16px/1.5 sans-serif; color: #111; background: #fff linear-gradient(#fff, #f4f4f4); }</style>
</head><body><p>Texto do material.</p><p id="fraco-no-quadro" style="color: #bbb">Texto claro demais dentro do quadro.</p></body></html>`;
const atributo = texto => texto.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const TELA_COM_QUADROS = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Tela com quadros</title>
<style>body { margin: 0; padding: 16px; font: 16px/1.5 sans-serif; color: #111; background: #fff; } iframe { width: 600px; height: 160px; border: 1px solid #767676; }</style>
</head><body><main>
  <h1>Tela com quadros</h1>
  <iframe title="Material" id="material" srcdoc="${atributo(PAGINA_DO_QUADRO)}"></iframe>
  <iframe title="Quadro fechado" id="fechado" sandbox="" srcdoc="${atributo('<p>Sem script aqui.</p>')}"></iframe>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela audita o conteúdo dos iframes e avisa o quadro que não pôde auditar', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent(TELA_COM_QUADROS);
    await expect(page.frameLocator('#material').locator('#fraco-no-quadro')).toBeVisible();

    const resultado = await auditarTela(page, 'Tela com quadros');
    expect(resultado.quadros, descreverResultado(resultado)).toEqual({ total: 2, auditados: 1, naoAuditados: [expect.any(String)] });
    // O texto fraco de dentro do quadro foi medido (com o gradiente do quadro neutralizado).
    expect(resultado.porRegra, descreverResultado(resultado)).toEqual({ 'color-contrast': 1 });
    expect(resultado.violacoes[0].alvos).toEqual(['#material #fraco-no-quadro']);
    expect(resultado.contraste.incompletos, descreverResultado(resultado)).toBe(0);
    expect(descreverResultado(resultado)).toContain('iframes: 1 de 2 auditados; sem auditoria');
    // A neutralização saiu também de dentro do quadro.
    expect(await page.frameLocator('#material').locator('body').evaluate(corpo => getComputedStyle(corpo).backgroundImage)).toContain('linear-gradient');
});

// Pendência do AG23a (fase4-pre, AGpend): o quadro era auditado como uma página de topo. Um
// simulador sem <title> nem lang, o visor de PDF do Chromium e o iframe que não carregou
// (vídeo sem internet) davam document-title, html-has-lang e meta-viewport que não são do
// IClass. Agora o quadro passa só pelas regras de conteúdo, e o visor de PDF e a página de
// erro do navegador ficam em naoAuditados com o motivo.
const PDF_DE_TESTE = Buffer.from([
    '%PDF-1.4',
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj',
    'trailer<</Root 1 0 R>>',
    '%%EOF',
].join('\n'));
const SIMULADOR_SEM_CABECALHO = '<meta name="viewport" content="width=device-width, user-scalable=no">'
    + '<p>Simulador sem título e sem idioma.</p>'
    + '<img id="sem-alt" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="16" height="16">';
const TELA_COM_QUADROS_DE_FORA = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Tela com quadros de fora</title>
<style>body { margin: 0; padding: 16px; font: 16px/1.5 sans-serif; color: #111; background: #fff; } iframe { width: 600px; height: 160px; border: 1px solid #767676; }</style>
</head><body><main>
  <h1>Tela com quadros de fora</h1>
  <iframe title="Simulador" id="simulador" srcdoc="${atributo(SIMULADOR_SEM_CABECALHO)}"></iframe>
  <iframe title="Apostila em PDF" id="pdf" src="http://material.teste/apostila.pdf"></iframe>
  <iframe title="Vídeo" id="video" src="http://127.0.0.1:9/embed/video"></iframe>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela roda só as regras de conteúdo nos iframes e deixa o visor de PDF e o quadro que não carregou de fora, com o motivo', async ({ page }) => {
    // Sem o leitor de PDF (chromium-headless-shell) o quadro do PDF vira download e não há
    // visor para deixar de fora: reprova aqui, dizendo por quê, e não no tempo esgotado abaixo.
    await exigirLeitorDePdf(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route('http://material.teste/**', route => route.fulfill({ status: 200, contentType: 'application/pdf', body: PDF_DE_TESTE }));
    await page.setContent(TELA_COM_QUADROS_DE_FORA);
    await expect(page.frameLocator('#simulador').locator('#sem-alt')).toBeAttached();
    // O quadro do vídeo cai na página de erro do navegador; o do PDF abre o visor. Um de cada:
    // com o visor, o PDF já dá dois quadros terminados em .pdf (o do iframe e o de dentro do
    // visor), e só contar não esperava o quadro do vídeo.
    await expect.poll(() => {
        const enderecos = page.frames().map(quadro => quadro.url());
        return { erro: enderecos.some(url => url.startsWith('chrome-error:')), pdf: enderecos.some(url => url.endsWith('.pdf')) };
    }).toEqual({ erro: true, pdf: true });

    const resultado = await auditarTela(page, 'Tela com quadros de fora');
    const detalhe = descreverResultado(resultado);
    // Do simulador, só o que é conteúdo: a imagem sem texto alternativo.
    expect(resultado.porRegra, detalhe).toEqual({ 'image-alt': 1 });
    expect(resultado.violacoes[0].alvos).toEqual(['#simulador #sem-alt']);
    for (const regra of ['document-title', 'html-has-lang', 'meta-viewport']) expect(resultado.porRegra[regra], detalhe).toBeUndefined();
    expect(resultado.quadros.total, detalhe).toBe(3);
    expect(resultado.quadros.auditados, detalhe).toBe(1);
    expect(resultado.quadros.naoAuditados, detalhe).toEqual([
        expect.stringMatching(/^#pdf \(http:\/\/material\.teste\/apostila\.pdf\): visor de PDF/),
        expect.stringMatching(/^#video \(chrome-error:.*\): o quadro não carregou/),
    ]);
    expect(detalhe).toContain('iframes: 1 de 3 auditados; sem auditoria: #pdf');

    // As regras pedidas pelo spec continuam valendo dentro do quadro.
    const semImagem = await auditarTela(page, 'Tela com quadros de fora, sem image-alt', { regras: { 'image-alt': { enabled: false } } });
    expect(semImagem.violacoes, descreverResultado(semImagem)).toEqual([]);
});

// Pendência do AG23a (fase4-pre, AGpend): no fundo só de gradiente, a cor sólida era uma só
// para o elemento, escolhida juntando as cores de todos os textos de dentro. No cartão que vai
// do branco ao cinza-escuro, com um texto preto e um quase branco, o branco é o pior para o
// texto claro: o texto preto era medido contra o branco e passava (falso verde). Agora cada texto
// é medido contra a pior parada para ele.
const TELA_GRADIENTE_DOIS_TEXTOS = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Gradiente com dois textos</title>
<style>
  body { margin: 0; padding: 16px; font: 16px/1.5 sans-serif; color: #111; background: #fff; }
  .faixa { padding: 8px; color: #000; background-image: linear-gradient(90deg, #ffffff, #333333); }
  .claro { color: #eeeeee; }
  .fundo-proprio { background-color: #1e3a8a; color: #fff; padding: 2px 4px; }
</style></head>
<body><main>
  <h1>Gradiente com dois textos</h1>
  <div class="faixa" id="faixa">Rótulo preto <strong class="claro" id="destaque-branco">e destaque branco</strong></div>
  <div class="faixa" id="cartao">
    <p id="titulo-preto">Título preto</p>
    <p class="claro" id="subtitulo-branco">Subtítulo branco</p>
    <p><span class="fundo-proprio" id="etiqueta">Etiqueta com fundo próprio</span></p>
  </div>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela mede cada texto de um fundo só de gradiente contra a pior parada para ele', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent(TELA_GRADIENTE_DOIS_TEXTOS);

    const resultado = await auditarTela(page, 'Gradiente com dois textos');
    const detalhe = descreverResultado(resultado);
    // Os quatro textos falham, cada um na sua ponta do gradiente (o preto no cinza-escuro, o
    // claro no branco); a etiqueta com fundo próprio passa.
    expect(resultado.porRegra, detalhe).toEqual({ 'color-contrast': 4 });
    expect([...resultado.violacoes[0].alvos].sort()).toEqual(['#destaque-branco', '#faixa', '#subtitulo-branco', '#titulo-preto']);
    expect(resultado.contraste.incompletos, detalhe).toBe(0);

    // Durante a neutralização: o elemento fica com a pior parada para o texto dele (o preto,
    // no cinza-escuro) e só o filho cujo texto tem outra pior parada ganha cor própria (o
    // claro, no branco); o título preto mede contra a cor do cartão. Depois, nada fica no style.
    const ids = ['faixa', 'destaque-branco', 'cartao', 'titulo-preto', 'subtitulo-branco', 'etiqueta'];
    await ligarNeutralizacao(page);
    const durante = await page.evaluate(lista => lista.map(id => getComputedStyle(document.getElementById(id)).backgroundColor), ids);
    await desligarNeutralizacao(page);
    expect(durante).toEqual(['rgb(51, 51, 51)', 'rgb(255, 255, 255)', 'rgb(51, 51, 51)', 'rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)', 'rgb(30, 58, 138)']);
    const depois = await page.evaluate(lista => lista.map(id => document.getElementById(id).getAttribute('style')), ids);
    expect(depois).toEqual([null, null, null, null, null, null]);
});

// Ajuste 1 do AGpend: o filho de fundo semitransparente (o bg-white/10 ou bg-black/10 de um
// selo sobre o cartão em gradiente) era tratado como fundo próprio, e o texto dele ficava de
// fora da escolha da parada: o axe o media contra a mistura com a parada escolhida para OUTRO
// texto (a ponta escura, a pior para o texto preto do cartão) e o selo claro passava, embora
// fique perto de 1,1:1 na ponta branca (falso verde). Agora o selo semitransparente ganha a
// cor dele misturada à pior parada para os textos de dentro dele.
const TELA_GRADIENTE_SEMITRANSPARENTE = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Gradiente com selo semitransparente</title>
<style>
  body { margin: 0; padding: 16px; font: 16px/1.5 sans-serif; color: #111; background: #fff; }
  .cartao { padding: 8px; color: #000; background-image: linear-gradient(90deg, #ffffff, #333333); }
  .selo { padding: 2px 4px; }
  .escurinho { background-color: rgba(0, 0, 0, 0.1); color: #eeeeee; }
  .leitoso { background-color: rgba(255, 255, 255, 0.9); color: #000; }
  .dentro { background-color: rgba(0, 0, 0, 0.1); }
</style></head>
<body><main>
  <h1>Gradiente com selo semitransparente</h1>
  <div class="cartao" id="cartao"><span class="selo escurinho" id="chip">Selo claro</span> Texto preto do cartão</div>
  <div class="cartao" id="cartao-leitoso">Texto preto <span class="selo leitoso" id="chip-leitoso">Selo leitoso</span></div>
  <div class="cartao" id="cartao-camadas">Texto preto <span class="selo escurinho" id="chip-fora"><b class="dentro" id="chip-dentro">Selo em duas camadas</b></span></div>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela mede o texto de um selo semitransparente sobre o gradiente contra a pior parada para ele', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent(TELA_GRADIENTE_SEMITRANSPARENTE);

    const resultado = await auditarTela(page, 'Gradiente com selo semitransparente');
    const detalhe = descreverResultado(resultado);
    // Os três cartões falham no texto preto (ponta cinza-escura); o selo claro e o de duas
    // camadas falham na ponta branca; o selo leitoso (branco a 90%) passa nas duas pontas.
    expect(resultado.porRegra, detalhe).toEqual({ 'color-contrast': 5 });
    expect([...resultado.violacoes[0].alvos].sort()).toEqual(['#cartao', '#cartao-camadas', '#cartao-leitoso', '#chip', '#chip-dentro']);
    expect(resultado.contraste.incompletos, detalhe).toBe(0);

    // Durante a neutralização: o selo claro fica com o preto a 10% sobre o branco (229, pelo
    // alfa que o navegador guarda); o de duas camadas, com a camada de fora sobre o branco (a
    // de dentro o axe mistura por cima); o leitoso não ganha cor (a pior parada dele é a do
    // cartão) e continua semitransparente.
    const ids = ['cartao', 'chip', 'chip-leitoso', 'chip-fora', 'chip-dentro'];
    await ligarNeutralizacao(page);
    const durante = await page.evaluate(lista => lista.map(id => getComputedStyle(document.getElementById(id)).backgroundColor), ids);
    await desligarNeutralizacao(page);
    expect(durante).toEqual(['rgb(51, 51, 51)', 'rgb(229, 229, 229)', 'rgba(255, 255, 255, 0.9)', 'rgb(229, 229, 229)', 'rgba(0, 0, 0, 0.1)']);
    const depois = await page.evaluate(lista => lista.map(id => document.getElementById(id).getAttribute('style')), ids);
    expect(depois).toEqual([null, null, null, null, null]);
});

// Ajuste 2 do AGpend: o selo semitransparente juntava todos os textos de dentro dele e
// ganhava uma parada só, a pior para o grupo. Num selo com dois textos de cores diferentes
// (rótulo claro e valor preto), um deles era medido contra a ponta boa e passava (falso
// verde). E o filho só ganhava cor própria quando a parada dele era outra que a do
// elemento de gradiente: o texto preto dentro de um parágrafo claro (que ganhou o branco)
// ficava medido contra o branco. Agora cada pai de texto é medido contra a pior parada para
// ele, comparada com a do ancestral pintado mais perto.
const TELA_GRADIENTE_SELO_DOIS_TEXTOS = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Selo com dois textos</title>
<style>
  body { margin: 0; padding: 16px; font: 16px/1.5 sans-serif; color: #111; background: #fff; }
  .cartao { padding: 8px; color: #000; background-image: linear-gradient(90deg, #ffffff, #333333); }
  .selo { padding: 2px 4px; background-color: rgba(0, 0, 0, 0.1); }
  .claro { color: #eeeeee; }
  .preto { color: #000; }
</style></head>
<body><main>
  <h1>Selo com dois textos</h1>
  <div class="cartao" id="cartao-selo"><span class="selo" id="selo"><b class="claro" id="rotulo-claro">Rótulo</b> <i class="preto" id="valor-preto">Valor</i></span></div>
  <div class="cartao" id="cartao-misto"><span class="selo claro" id="selo-misto">Rótulo claro <i class="preto" id="valor-misto">valor preto</i></span></div>
  <div class="cartao" id="cartao-aninhado"><p class="claro" id="paragrafo-claro">Texto claro <i class="preto" id="dentro-preto">e preto dentro</i></p></div>
</main></body></html>`;

test('[UC-ACESSIBILIDADE-001] auditarTela mede cada texto de dentro de um selo semitransparente contra a pior parada para ele', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent(TELA_GRADIENTE_SELO_DOIS_TEXTOS);

    const resultado = await auditarTela(page, 'Selo com dois textos');
    const detalhe = descreverResultado(resultado);
    // Os seis textos falham, cada um na sua ponta: os claros no branco, os pretos no
    // cinza-escuro (com o preto a 10% do selo por cima).
    expect(resultado.porRegra, detalhe).toEqual({ 'color-contrast': 6 });
    expect([...resultado.violacoes[0].alvos].sort()).toEqual(['#dentro-preto', '#paragrafo-claro', '#rotulo-claro', '#selo-misto', '#valor-misto', '#valor-preto']);
    expect(resultado.contraste.incompletos, detalhe).toBe(0);

    // Durante a neutralização: o selo sem texto direto fica com a pior parada para o grupo
    // (o rótulo claro, no branco: 229 com o preto a 10%), e o valor preto ganha a cor dele
    // (o preto a 10% sobre o cinza-escuro: 46); o selo com texto direto fica com a parada do
    // texto direto; o preto dentro do parágrafo claro ganha o cinza-escuro, embora seja a
    // mesma parada do cartão, porque o pai dele ficou com o branco.
    const ids = ['cartao-selo', 'selo', 'rotulo-claro', 'valor-preto', 'selo-misto', 'valor-misto', 'paragrafo-claro', 'dentro-preto'];
    await ligarNeutralizacao(page);
    const durante = await page.evaluate(lista => lista.map(id => getComputedStyle(document.getElementById(id)).backgroundColor), ids);
    await desligarNeutralizacao(page);
    expect(durante).toEqual([
        'rgb(51, 51, 51)', 'rgb(229, 229, 229)', 'rgba(0, 0, 0, 0)', 'rgb(46, 46, 46)',
        'rgb(229, 229, 229)', 'rgb(46, 46, 46)', 'rgb(255, 255, 255)', 'rgb(51, 51, 51)',
    ]);
    const depois = await page.evaluate(lista => lista.map(id => document.getElementById(id).getAttribute('style')), ids);
    expect(depois).toEqual(ids.map(() => null));
});
