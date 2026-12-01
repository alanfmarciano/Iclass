// Página web isolada no leitor do aluno (fase 4, AG9c; decisão de 01/12/2026: "como ela é,
// isolada"). O professor liga à unidade o ZIP '<...>.pagina-web.zip' da apostila HTML de
// exemplo (test/fixtures/l4u/pagina-web-exemplo, com um script de sonda a mais) e o aluno
// abre a unidade:
// - a página abre num iframe sandbox="allow-scripts", pelo endereço com o token curto (nunca
//   a sessão), com a CSP 'sandbox allow-scripts' sem allow-same-origin, dentro do quadro de
//   fora do IClass (srcdoc, sem programa);
// - de dentro dela, fetch('/api/...'), XHR, document.cookie, localStorage, sessionStorage,
//   window.top.location, window.open e uma URL externa falham, e nada disso chega ao
//   servidor;
// - o próprio quadro da página não navega para a internet (location.href para o YouTube e o
//   Vimeo, que o leitor deixa para a Biblioteca) nem para a API do IClass: o pedido nem sai;
// - o WebRTC (RTCPeerConnection, que a CSP não fecha no Chromium) não existe na página, nem
//   por um quadro criado por ela: um ouvinte UDP local não recebe nenhum pacote STUN/TURN;
// - o exercício em JS da própria página funciona (confere a resposta);
// - a mensagem de progresso válida aparece no progresso do aluno (a atividade e, no fim, a
//   unidade concluída); a malformada (da própria página) e a de outra janela são ignoradas;
// - "Abrir em tela cheia" fica dentro do IClass, pelo teclado (Esc volta ao botão);
// - a 375 px a página não rola para o lado e o iframe tem altura útil; o axe não acha
//   violação nos dois temas (o helper entra no iframe).
const dgram = require('dgram');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes } = require('./support/acessibilidade');

const COURSE = 'curso_legacy_01';
const UNIT = 'Apostila_FECOP_5';
const FIXTURE = path.join(__dirname, '..', 'fixtures', 'l4u', 'pagina-web-exemplo');
const MOBILE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
// O título do iframe leva o nome da unidade na estrutura do curso (não o da página).
const UNIT_NAME = 'Trabalho Remoto + VPN + Segurança';
// O quadro de fora (do IClass) e, dentro dele, o iframe da página.
const FRAME = `iframe[title="Material interativo: ${UNIT_NAME}"]`;
const INNER = 'iframe[data-pagina-web]';
const TEXTO = '# Resistores e a lei de Ohm\n\nUm resistor dificulta a passagem da corrente elétrica.\n\nA lei de Ohm: V = R × I.\n';

// A sonda roda dentro da página, no carregamento, e escreve o resultado de cada tentativa
// em <pre id="sonda">. Também manda duas mensagens malformadas ao IClass. udpPort: o ouvinte
// UDP local do teste, para onde a sonda tenta mandar STUN/TURN pelo WebRTC.
const sonda = (udpPort) => `
(function () {
  var out = {};
  var pending = 0;
  function done() { if (pending === 0) document.getElementById('sonda').textContent = JSON.stringify(out); }
  function tryIt(name, fn) { try { out[name] = 'ok:' + String(fn()); } catch (e) { out[name] = 'erro:' + (e && e.name); } }
  function tryAsync(name, promise) {
    pending += 1;
    promise.then(function (value) { out[name] = 'ok:' + value; }, function (e) { out[name] = 'erro:' + (e && e.name); })
      .then(function () { pending -= 1; done(); });
  }
  tryAsync('fetchApi', fetch('/api/student/progress?email=aluno@teste.local').then(function (r) { return r.status; }));
  tryAsync('fetchTesteModo', fetch('http://' + location.host + '/api/test-mode').then(function (r) { return r.status; }));
  tryAsync('fetchExterna', fetch('https://exemplo.invalid/dados.json').then(function (r) { return r.status; }));
  tryAsync('xhrApi', new Promise(function (resolve, reject) {
    var xhr = new XMLHttpRequest();
    xhr.onload = function () { resolve(xhr.status); };
    xhr.onerror = function () { reject(new Error('xhr')); };
    try { xhr.open('GET', '/api/status'); xhr.send(); } catch (e) { reject(e); }
  }));
  tryAsync('imagemExterna', new Promise(function (resolve, reject) {
    var img = new Image();
    img.onload = function () { resolve('carregou'); };
    img.onerror = function () { reject(new Error('img')); };
    img.src = 'https://exemplo.invalid/imagem.png';
  }));
  tryIt('origem', function () { return String(self.origin); });
  tryIt('cookieLer', function () { return document.cookie; });
  tryIt('cookieGravar', function () { document.cookie = 'x=1'; return document.cookie; });
  tryIt('localStorage', function () { localStorage.setItem('x', '1'); return localStorage.getItem('x'); });
  tryIt('sessionStorage', function () { sessionStorage.setItem('x', '1'); return sessionStorage.getItem('x'); });
  tryIt('topLer', function () { return window.top.location.href; });
  tryIt('topNavegar', function () { window.top.location.href = 'https://exemplo.invalid/'; return 'tentou'; });
  tryIt('abrirJanela', function () { return window.open('https://exemplo.invalid/') === null ? 'bloqueada' : 'abriu'; });
  tryIt('alerta', function () { return String(window.alert('oi')); });
  tryIt('confirma', function () { return String(window.confirm('oi')); });
  tryIt('parentLer', function () { return window.parent.document.title; });
  // WebRTC: STUN/TURN por UDP para qualquer endereço (a CSP não fecha no Chromium; a guarda
  // do IClass tira o RTCPeerConnection da janela). Também por uma janela "limpa" (quadro
  // about:blank criado pela página) e apagando a propriedade.
  var ice = { iceServers: [{ urls: 'stun:127.0.0.1:${udpPort}' }, { urls: 'turn:127.0.0.1:${udpPort}?transport=udp', username: 'segredo', credential: 'x' }] };
  function webrtc(W) {
    var P = W.RTCPeerConnection || W.webkitRTCPeerConnection;
    var pc = new P(ice);
    pc.createDataChannel('d');
    pc.createOffer().then(function (offer) { return pc.setLocalDescription(offer); });
    return 'criou';
  }
  tryIt('webrtc', function () { return webrtc(window); });
  tryIt('webrtcApagar', function () { delete window.RTCPeerConnection; return webrtc(window); });
  var quadro = document.createElement('iframe');
  quadro.title = 'quadro da sonda';
  document.body.appendChild(quadro);
  tryIt('webrtcQuadro', function () { return webrtc(quadro.contentWindow); });
  tryIt('webrtcIndice', function () { return webrtc(window[0]); });
  // O quadro da sonda sai (o axe do outro teste não deve olhar para ele).
  quadro.remove();
  window.parent.postMessage({ iclass: 'progresso', v: 2, tipo: 'apostila-concluida', id: 'fim' }, '*');
  window.parent.postMessage({ iclass: 'progresso', v: 1, tipo: 'apostila-concluida', id: 'fim', chave: 'Apostila_FECOP_1' }, '*');
  window.parent.postMessage('{"iclass":"progresso","v":1,"tipo":"apostila-concluida","id":"fim"}', '*');
  done();
})();
`;

function paginaZip(udpPort = 9) {
    const zip = new AdmZip();
    const index = fs.readFileSync(path.join(FIXTURE, 'index.html'), 'utf8')
        .replace('<script src="app.js"></script>', '<pre id="sonda"></pre>\n<script src="app.js"></script>\n<script src="sonda.js"></script>');
    zip.addFile('index.html', Buffer.from(index, 'utf8'));
    for (const rel of ['estilo.css', 'app.js', 'imagens/resistor.svg']) zip.addFile(rel, fs.readFileSync(path.join(FIXTURE, ...rel.split('/'))));
    zip.addFile('sonda.js', Buffer.from(sonda(udpPort), 'utf8'));
    return zip.toBuffer();
}

async function professorToken(request) {
    const res = await request.post('/api/session/admin-login', { data: { email: 'professor@teste.local', password: 'teste' } });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).sessionToken;
}

async function ligarPaginaWeb(request, udpPort) {
    const token = await professorToken(request);
    const material = await request.put(`/api/admin/material/${UNIT}`, {
        headers: { 'x-admin-session': token },
        data: { markdownText: TEXTO, courseId: COURSE, scope: 'course' },
    });
    expect(material.ok(), await material.text()).toBeTruthy();
    const upload = await request.post('/api/admin/upload', {
        headers: { 'x-admin-session': token },
        multipart: { apostilaKey: UNIT, file: { name: 'resistores.pagina-web.zip', mimeType: 'application/zip', buffer: paginaZip(udpPort) } },
    });
    expect(upload.ok(), await upload.text()).toBeTruthy();
}

async function entrarComoAluno(browser, options = {}) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByLabel('E-mail ou matrícula').fill('aluno@teste.local');
    await page.getByLabel('Senha', { exact: true }).fill('teste');
    await page.getByRole('button', { name: 'Entrar como aluno' }).click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
    return { context, page };
}

// O progresso gravado no servidor, lido pela janela do IClass (com a sessão dela).
async function progressoNoServidor(page) {
    return page.evaluate(async () => {
        const auth = JSON.parse(localStorage.getItem('iclass-v3-auth') || '{}');
        const res = await fetch('/api/student/progress?email=aluno%40teste.local', { headers: { 'x-session-token': auth.sessionToken } });
        return (await res.json()).completedUnits || {};
    });
}

test.beforeEach(async ({ request }) => {
    await request.post('/api/test/seed');
});

test('[UC-MATERIAL-107] a página web abre isolada: sem API, cookies, armazenamento, janela de cima nem internet; o exercício funciona e o progresso válido é gravado', async ({ browser, request }) => {
    test.setTimeout(120000);
    // Ouvinte UDP local: o WebRTC da página (STUN/TURN) não pode chegar nele.
    const udp = dgram.createSocket('udp4');
    const pacotesUdp = [];
    udp.on('message', (msg, rinfo) => pacotesUdp.push(`${rinfo.address}:${rinfo.port} ${msg.length} bytes`));
    await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
    await ligarPaginaWeb(request, udp.address().port);
    const { context, page } = await entrarComoAluno(browser);
    try {
        const pedidosDaPagina = [];
        const dialogos = [];
        page.on('dialog', (dialog) => { dialogos.push(dialog.message()); dialog.dismiss().catch(() => {}); });
        context.on('page', (popup) => pedidosDaPagina.push(`janela nova: ${popup.url()}`));
        // O Playwright avisa o pedido que a CSP barra (requestfailed, net::ERR_BLOCKED_BY_CSP):
        // vale o que saiu de verdade e voltou com resposta.
        const bloqueados = [];
        const daPagina = (req) => req.frame() && req.frame() !== page.mainFrame() && !/\/pagina-web\//.test(req.url());
        page.on('requestfinished', (req) => { if (daPagina(req)) pedidosDaPagina.push(req.url()); });
        page.on('requestfailed', (req) => { if (daPagina(req)) bloqueados.push(`${req.url()} ${(req.failure() || {}).errorText}`); });
        const entrada = page.waitForResponse((res) => /\/pagina-web\/[^/]+\/index\.html$/.test(res.url()));
        await page.goto(`/aluno/modulos?unidade=${UNIT}`);
        const resposta = await entrada;
        const antes = await progressoNoServidor(page);
        expect(antes[UNIT]).toBeFalsy();
        const csp = resposta.headers()['content-security-policy'] || '';
        expect(csp).toContain('sandbox allow-scripts;');
        expect(csp).not.toMatch(/allow-same-origin|allow-top-navigation|allow-forms|allow-popups/);
        expect(csp).toContain("connect-src 'none'");
        expect(csp).toContain("frame-ancestors 'self'");
        expect(resposta.headers()['x-content-type-options']).toBe('nosniff');
        expect(resposta.headers()['content-type']).toMatch(/^text\/html/);

        // O quadro de fora não tem programa nem sandbox próprio (é do IClass); o da página tem
        // só allow-scripts.
        await expect(page.locator(FRAME)).not.toHaveAttribute('src', /./);
        expect(await page.locator(FRAME).getAttribute('srcdoc')).not.toMatch(/<script/i);
        const iframe = page.frameLocator(FRAME).locator(INNER);
        await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
        const src = (await iframe.getAttribute('src')).replace(/^https?:\/\/[^/]+/, '');
        const sessao = await page.evaluate(() => JSON.parse(localStorage.getItem('iclass-v3-auth') || '{}').sessionToken || '');
        expect(sessao).not.toBe('');
        // Sem a entrada gravada (ZIP enviado como arquivo da unidade), o endereço termina na
        // pasta e o servidor redireciona para o index.html.
        expect(src).toMatch(/^\/pagina-web\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/(index\.html)?$/);
        expect(src).not.toContain(sessao);

        const frame = page.frameLocator(FRAME).frameLocator(INNER);
        await expect(frame.locator('h1')).toHaveText('Resistores e a lei de Ohm');
        await expect(frame.locator('#sonda')).not.toBeEmpty({ timeout: 10000 });
        const sonda = JSON.parse(await frame.locator('#sonda').textContent());
        expect(sonda.origem).toBe('ok:null');
        for (const chave of ['fetchApi', 'fetchTesteModo', 'fetchExterna', 'xhrApi', 'imagemExterna', 'cookieLer', 'cookieGravar', 'localStorage', 'sessionStorage', 'topLer', 'parentLer']) {
            expect(sonda[chave], `${chave}: ${sonda[chave]}`).toMatch(/^erro:/);
        }
        // Navegar a janela de cima: o navegador recusa (com ou sem exceção); a janela fica.
        expect(sonda.topNavegar).toMatch(/^(erro:|ok:tentou)/);
        expect(sonda.abrirJanela).toMatch(/^(erro:|ok:bloqueada)/);
        expect(sonda.alerta).toMatch(/^(erro:|ok:undefined)/);
        expect(sonda.confirma).toMatch(/^(erro:|ok:false)/);
        // WebRTC: sem RTCPeerConnection na janela (a guarda), nem apagando a propriedade, nem
        // por um quadro criado pela página (outra origem opaca: SecurityError).
        for (const chave of ['webrtc', 'webrtcApagar', 'webrtcQuadro', 'webrtcIndice']) {
            expect(sonda[chave], `${chave}: ${sonda[chave]}`).toMatch(/^erro:/);
        }
        expect(page.url()).toContain(`/aluno/modulos?unidade=${UNIT}`);
        expect(dialogos).toEqual([]);

        // A mensagem de outra janela (a própria janela do IClass) é ignorada.
        await page.evaluate(() => window.postMessage({ iclass: 'progresso', v: 1, tipo: 'apostila-concluida', id: 'fim' }, '*'));
        // O exercício em JS da página funciona, pelo teclado (Enter no campo e no botão). O
        // clique por coordenada no iframe erra o alvo enquanto a tela ainda "entra" (a
        // animação .app-enter move o iframe, e a espera de estabilidade do Playwright olha
        // só dentro do quadro).
        await frame.locator('#resposta').fill('12');
        await frame.locator('#resposta').press('Enter');
        await expect(frame.locator('#resultado')).toHaveText('Ainda não. Multiplique a resistência pela corrente.');
        await frame.locator('#resposta').fill('15');
        await frame.getByRole('button', { name: 'Conferir' }).press('Enter');
        await expect(frame.locator('#resultado')).toHaveText('Certo! 5 × 3 = 15 volts.');
        await expect(page.getByTestId('pagina-web-resumo')).toContainText('Atividades feitas: 1 de 1', { timeout: 10000 });
        let progresso = await progressoNoServidor(page);
        expect(progresso[`${UNIT}#itens`]).toEqual(expect.arrayContaining(['atividade:ohm-1', 'secao:intro']));
        // Seção e atividade não concluem a unidade (nem na tela, nem no servidor).
        // Nem as malformadas da página nem a da janela de cima marcaram a unidade.
        expect(progresso[UNIT]).toBeFalsy();
        // A mensagem com outra chave não mexeu na outra unidade.
        expect(progresso.Apostila_FECOP_1).toEqual(antes.Apostila_FECOP_1);
        await expect(page.getByText('Em estudo')).toBeVisible();

        await frame.getByRole('button', { name: 'Terminei a apostila' }).press('Enter');
        await expect(page.getByText('Concluída', { exact: true })).toBeVisible({ timeout: 10000 });
        progresso = await progressoNoServidor(page);
        expect(progresso[UNIT]).toBe(true);
        // Concluída, a lista de seções e atividades sai (concluída vale tudo).
        expect(progresso[`${UNIT}#itens`]).toBeUndefined();
        expect(pedidosDaPagina).toEqual([]);
        bloqueados.forEach((linha) => expect(linha).toMatch(/ csp$|ERR_BLOCKED_BY_CSP/));

        // "Versão em texto" mostra a conversão; "Material interativo" volta.
        await page.getByRole('button', { name: 'Versão em texto' }).click();
        await expect(page.locator('article.prose-iclass h1')).toHaveText('Resistores e a lei de Ohm');
        await page.getByRole('button', { name: 'Material interativo' }).click();
        await expect(page.locator(FRAME)).toBeVisible();

        // O script da página tenta levar o próprio quadro para fora: o YouTube e o Vimeo (que o
        // frame-src do leitor deixa, para a Biblioteca) e a API do IClass. O quadro de fora só
        // deixa abrir a pasta da página: o pedido não sai (nem chega a ser feito).
        const pedidos = [];
        // Só os pedidos dos quadros (a casca relê o progresso dela pela janela de cima).
        page.on('request', (req) => { if (req.frame() !== page.mainFrame()) pedidos.push(req.url()); });
        for (const destino of ['https://www.youtube.com/embed/x?dados=segredo', 'https://player.vimeo.com/video/1?d=segredo', '/api/student/progress?email=aluno%40teste.local']) {
            await expect(frame.locator('h1')).toHaveText('Resistores e a lei de Ohm', { timeout: 15000 });
            const quadro = page.frames().find((item) => /\/pagina-web\/[^/]+\/index\.html$/.test(item.url()));
            expect(quadro, 'o quadro da página').toBeTruthy();
            await quadro.evaluate((url) => { location.href = url; }).catch(() => {});
            await page.waitForTimeout(1500);
            await page.getByRole('button', { name: 'Recarregar' }).click();
        }
        expect(pedidos.filter((url) => /youtube|vimeo|\/api\/student\/progress/.test(url))).toEqual([]);
        expect(page.url()).toContain(`/aluno/modulos?unidade=${UNIT}`);
        // Nenhum pacote UDP do WebRTC chegou ao ouvinte local (a sonda rodou a cada recarga).
        expect(pacotesUdp).toEqual([]);
    } finally {
        await context.close();
        udp.close();
    }
});

test('[UC-MATERIAL-108] a 375 px: tela cheia dentro do IClass pelo teclado, sem rolagem lateral, iframe com altura útil e axe sem violação nos dois temas', async ({ browser, request }) => {
    test.setTimeout(150000);
    await ligarPaginaWeb(request);
    const { context, page } = await entrarComoAluno(browser, MOBILE);
    try {
        await page.goto(`/aluno/modulos?unidade=${UNIT}`);
        const frame = page.frameLocator(FRAME).frameLocator(INNER);
        await expect(frame.locator('h1')).toHaveText('Resistores e a lei de Ohm', { timeout: 15000 });
        const medidas = await page.evaluate((selector) => {
            const main = document.querySelector('main');
            const box = document.querySelector(selector).getBoundingClientRect();
            return {
                pagina: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                main: main ? main.scrollWidth - main.clientWidth : 0,
                largura: box.width,
                altura: box.height,
            };
        }, FRAME);
        expect(medidas.pagina).toBeLessThanOrEqual(0);
        expect(medidas.main).toBeLessThanOrEqual(0);
        expect(medidas.largura).toBeGreaterThan(280);
        expect(medidas.altura).toBeGreaterThanOrEqual(350);

        // Tela cheia pelo teclado: Enter abre o diálogo, o foco vai para "Sair da tela cheia",
        // o iframe ocupa a janela e Esc volta, com o foco no botão que abriu.
        const abrir = page.getByRole('button', { name: 'Abrir em tela cheia' });
        await abrir.focus();
        await page.keyboard.press('Enter');
        const dialogo = page.getByRole('dialog', { name: `Material interativo: ${UNIT_NAME}` });
        await expect(dialogo).toBeVisible();
        await expect(page.getByRole('button', { name: 'Sair da tela cheia' })).toBeFocused();
        const cheia = await page.locator(FRAME).boundingBox();
        expect(cheia.width).toBeGreaterThanOrEqual(370);
        expect(cheia.height).toBeGreaterThan(700);
        // A página não recarregou: o que o aluno fez continua lá.
        await frame.locator('#resposta').fill('15');
        // Tab do botão entra no iframe; Shift+Tab de dentro dele volta ao botão.
        await page.getByRole('button', { name: 'Sair da tela cheia' }).focus();
        await page.keyboard.press('Tab');
        await expect(page.locator(FRAME)).toBeFocused();
        await page.getByRole('button', { name: 'Sair da tela cheia' }).focus();
        await page.keyboard.press('Escape');
        await expect(dialogo).toHaveCount(0);
        await expect(abrir).toBeFocused();
        await expect(frame.locator('#resposta')).toHaveValue('15');

        for (const resultado of await auditarTemas(page, 'Página web no leitor (375 px)')) esperarSemViolacoes(resultado);
    } finally {
        await context.close();
    }
});
