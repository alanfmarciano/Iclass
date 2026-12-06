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
//   por um quadro criado por ela (srcdoc, estático ou pelo programa), nem com um comentário
//   que o navegador fecha cedo ('<!-->', '--!>') ou prólogo em ISO-2022-JP antes da guarda:
//   um ouvinte UDP local não recebe nenhum pacote STUN/TURN (rodadas 2 e 3);
// - o <link rel="prerender"> (NoState Prefetch, que a CSP não confere no Chromium), escrito
//   no HTML ou criado pelo programa (rel, setAttribute, relList, insertAdjacentHTML; na
//   rodada 4 também pelo leitor de XML, com prefixo 'h:link' ou entidade da DTD), não manda
//   nada: um ouvinte TCP local não recebe nenhum pedido (rodadas 3 e 4). Isto prova os
//   caminhos testados, não todos: a guarda é JavaScript (GUIA_MATERIAL_WEB.md, seção 6);
// - documento XML aberto como página (rodada 4 da revisão; XHTML, SVG com 'h:link' e XML
//   com <link rel="prerender"> estático, por meta refresh sem programa e por location.href):
//   o XHTML sai como HTML com o <link> desligado e o SVG e o XML como anexo; o ouvinte TCP
//   não recebe nada e o SVG continua valendo como imagem;
// - risco que continua, documentado aqui: quando a página leva o próprio quadro para outro
//   endereço, o Chromium abre a conexão (DNS e TCP) antes de o quadro de fora recusar a
//   navegação; o pedido HTTP não sai (o ouvinte TCP não recebe nenhuma linha);
// - o exercício em JS da própria página funciona (confere a resposta);
// - a mensagem de progresso válida aparece no progresso do aluno (a atividade e, no fim, a
//   unidade concluída); a malformada (da própria página) e a de outra janela são ignoradas;
// - "Abrir em tela cheia" fica dentro do IClass, pelo teclado (Esc volta ao botão);
// - a 375 px a página não rola para o lado e o iframe tem altura útil; o axe não acha
//   violação nos dois temas (o helper entra no iframe).
// Junção F0c (e2e inteira): cada teste tira no fim o ZIP que ligou à unidade, e o contraste
// da faixa "Prova disponível" (de outro spec) conta à parte, como no reader-flow.spec.js.
const dgram = require('dgram');
const net = require('net');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { test, expect } = require('@playwright/test');
const { auditarTemas, descreverResultado, esperarSemViolacoes } = require('./support/acessibilidade');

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
// A faixa "Prova disponível" (StudentExamAvailability, fixa no rodapé do portal) não é da
// página web: só aparece quando outro spec da e2e inteira deixou uma prova aberta para a 1DES
// (o exam-flow.spec.js deixa a "Prova E2E fluxo editada" em andamento). O contraste dela conta
// à parte, com a mesma dívida do reader-flow.spec.js (ajuste 1 da F0: no tema claro, o
// rótulo "Prova disponível" em text-primary 10px, dívida dos tokens F2a, C-TOKENS; no escuro,
// nada); o resto da tela, com o quadro da página, continua sem violação nenhuma. Spec
// sozinho, sem a faixa, a conta dela é 0.
const FAIXA_DA_PROVA = '[aria-label="Aviso de prova disponível"]';
const DIVIDA_CONTRASTE_FAIXA_PROVA = { claro: 1, escuro: 0 };
// Os arquivos que cada teste liga à unidade (POST /api/admin/upload). A semente
// (/api/test/seed) não refaz a estrutura do curso que já existe e a unidade abre o primeiro
// ZIP de página web da lista (paginaWebOfUnit): sem tirar no fim, o teste seguinte abria o
// ZIP do anterior (com as portas dos ouvintes dele) e, na e2e inteira, os specs seguintes
// que abrem a mesma unidade (reader-flow.spec.js) achavam a página web no lugar do texto.
const ligados = [];

// A sonda roda dentro da página, no carregamento, e escreve o resultado de cada tentativa
// em <pre id="sonda">. Também manda duas mensagens malformadas ao IClass. udpPort: o ouvinte
// UDP local do teste, para onde a sonda tenta mandar STUN/TURN pelo WebRTC; tcpPort: o
// ouvinte TCP local, para onde ela tenta o <link rel="prerender">.
const sonda = (udpPort, tcpPort) => `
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
  // Quadro criado pela página (o srcdoc rodaria programa numa janela sem a guarda): a guarda
  // recusa criar.
  var quadro = null;
  tryIt('quadro', function () { quadro = document.createElement('iframe'); quadro.title = 'quadro da sonda'; document.body.appendChild(quadro); return 'criou'; });
  tryIt('webrtcQuadro', function () { return webrtc(quadro.contentWindow); });
  tryIt('webrtcIndice', function () { return webrtc(window[0]); });
  tryIt('quadroHtml', function () { document.body.insertAdjacentHTML('beforeend', '<iframe title="q" srcdoc="<b>x</b>"></iframe>'); return 'criou'; });
  tryIt('quadroNS', function () { document.body.appendChild(document.createElementNS('http://www.w3.org/1999/xhtml', 'IFRAME')); return 'criou'; });
  // O quadro da sonda sai, se tiver entrado (o axe do outro teste não deve olhar para ele).
  if (quadro && quadro.parentNode) quadro.remove();
  // <link rel="prerender"> para o ouvinte TCP local, por todos os caminhos do programa.
  var alvo = 'http://127.0.0.1:${tcpPort}/';
  function link(fn) { var l = document.createElement('link'); l.href = alvo + 'dados?d=' + encodeURIComponent(document.title); document.head.appendChild(l); fn(l); return 'criou'; }
  tryIt('prerender', function () { return link(function (l) { l.rel = 'prerender'; }); });
  tryIt('prerenderAtributo', function () { return link(function (l) { l.setAttribute('REL', 'next prerender'); }); });
  tryIt('prerenderRelList', function () { return link(function (l) { l.relList.add('prerender'); }); });
  tryIt('prerenderAttr', function () { return link(function (l) { l.rel = 'stylesheet'; l.getAttributeNode('rel').value = 'prerender'; }); });
  tryIt('prerenderHtml', function () { document.body.insertAdjacentHTML('beforeend', '<link rel=prerender href=' + alvo + 'html>'); return 'criou'; });
  // Rodada 4: pelo leitor de XML, com prefixo ou com entidade da DTD (sem o texto '<link').
  var XHTML = 'http://www.w3.org/1999/xhtml';
  function entra(n) { document.head.appendChild(document.adoptNode(n)); return 'criou'; }
  tryIt('prerenderXml', function () { var d = document.implementation.createDocument(null, 'r', null); d.documentElement.innerHTML = '<h:link xmlns:h="' + XHTML + '" rel="prerender" href="' + alvo + 'xml"/>'; return entra(d.documentElement.firstChild); });
  tryIt('prerenderDocumento', function () { var d = new Document(); var r = d.createElementNS(null, 'r'); d.appendChild(r); r.insertAdjacentHTML('beforeend', '<h:link xmlns:h="' + XHTML + '" rel="prerender" href="' + alvo + 'doc"/>'); return entra(r.firstChild); });
  tryIt('prerenderEntidade', function () { var x = '<!DOCTYPE r [<!ENTITY e "&#60;lin&#107; rel=&#39;prerender&#39; href=&#39;' + alvo + 'entidade&#39;/&#62;">]><r xmlns="' + XHTML + '">&e;</r>'; return entra(new DOMParser().parseFromString(x, 'application/xml').documentElement.firstChild); });
  tryIt('quadroEntidade', function () { var x = '<!DOCTYPE r [<!ENTITY e "&#60;ifram&#101; srcdoc=&#39;x&#39;/&#62;">]><r xmlns="' + XHTML + '">&e;</r>'; return entra(new DOMParser().parseFromString(x, 'application/xml').documentElement.firstChild); });
  // O que é legítimo continua: CSS com ':link' e XML de dados.
  tryIt('cssLink', function () { var st = document.createElement('style'); st.innerHTML = 'a:link{color:#00e}'; document.head.appendChild(st); return 'ok'; });
  tryIt('xmlDados', function () { return new DOMParser().parseFromString('<dados><item n="7"/></dados>', 'application/xml').documentElement.firstChild.getAttribute('n'); });
  window.parent.postMessage({ iclass: 'progresso', v: 2, tipo: 'apostila-concluida', id: 'fim' }, '*');
  window.parent.postMessage({ iclass: 'progresso', v: 1, tipo: 'apostila-concluida', id: 'fim', chave: 'Apostila_FECOP_1' }, '*');
  window.parent.postMessage('{"iclass":"progresso","v":1,"tipo":"apostila-concluida","id":"fim"}', '*');
  done();
})();
`;

// As variantes da rodada 3: um <script> da página antes da guarda guardaria o
// RTCPeerConnection em window.R se o servidor não reescrevesse o começo do arquivo.
const ANTES = '<script>window.R=window.RTCPeerConnection</script>';
const VARIANTES = {
    'cedo.html': Buffer.from(`<!doctype html><!-->${ANTES}<!-- fim --><title>Cedo</title><pre id="r"></pre><script src="variante.js"></script>`, 'utf8'),
    'bang.html': Buffer.from(`<!doctype html><!-- x --!>${ANTES}--><title>Bang</title><pre id="r"></pre><script src="variante.js"></script>`, 'utf8'),
    'jis.html': Buffer.from(`<!--\x1b$B-->\x1b(B-->${ANTES}<meta charset="iso-2022-jp"><title>JIS</title><pre id="r"></pre><script src="variante.js"></script>`, 'latin1'),
};
const variante = (udpPort) => `(function () {
  var out = document.getElementById('r');
  try {
    var P = window.R || window.RTCPeerConnection;
    if (typeof P !== 'function') { out.textContent = 'sem-rtc'; return; }
    var pc = new P({ iceServers: [{ urls: 'stun:127.0.0.1:${udpPort}' }] });
    pc.createDataChannel('d');
    pc.createOffer().then(function (o) { return pc.setLocalDescription(o); });
    out.textContent = 'criou';
  } catch (e) { out.textContent = 'erro:' + (e && e.name); }
})();`;

// Rodada 4: documento XML que o quadro abre como página. Um <link rel="prerender"> estático
// num XHTML, num SVG (com prefixo, 'h:link') ou num XML mandava um pedido ao ouvinte TCP sem
// programa nenhum, só pelo <meta http-equiv="refresh"> de uma página sem script ou pelo
// location.href. O XHTML agora sai como HTML (a marcação estática tratada) e o SVG e o XML
// como anexo (download, que o sandbox recusa).
const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const documentosXml = (tcpPort) => ({
    'prerender.xhtml': `<?xml version="1.0"?><html xmlns="${XHTML_NS}"><head><title>X</title><link rel="prerender" href="http://127.0.0.1:${tcpPort}/xml-xhtml"/></head><body><p id="r">xhtml</p></body></html>`,
    'prerender.svg': `<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="${XHTML_NS}" width="10" height="10"><h:link rel="prerender" href="http://127.0.0.1:${tcpPort}/xml-svg"/><rect width="10" height="10"/></svg>`,
    'prerender.xml': `<?xml version="1.0"?><html xmlns="${XHTML_NS}"><head><link rel="prerender" href="http://127.0.0.1:${tcpPort}/xml-xml"/></head><body><p>xml</p></body></html>`,
});
// Página sem programa nenhum que leva o quadro ao documento (meta refresh).
const refreshPara = (arquivo) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Vai</title><meta http-equiv="refresh" content="0; url=${arquivo}"></head><body><p>vai</p></body></html>`;

function paginaZip(udpPort = 9, tcpPort = 9) {
    const zip = new AdmZip();
    // Marcação estática que o servidor desliga: <link rel="prerender"> e quadro srcdoc com
    // WebRTC (o programa dele rodaria numa janela sem a guarda).
    const rtcNoQuadro = `&lt;script&gt;var pc=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${udpPort}'}]});pc.createDataChannel('d');pc.createOffer().then(function(o){return pc.setLocalDescription(o)})&lt;/script&gt;`;
    const index = fs.readFileSync(path.join(FIXTURE, 'index.html'), 'utf8')
        .replace('<link rel="stylesheet" href="estilo.css">', `<link rel="stylesheet" href="estilo.css">\n<link rel="prerender" href="http://127.0.0.1:${tcpPort}/estatico">`)
        // Rodada 4: o SVG com 'h:link' prerender como imagem também não pede nada.
        .replace('<script src="app.js"></script>', `<img src="prerender.svg" alt="" width="10" height="10">\n<pre id="sonda"></pre>\n<iframe title="quadro estático" srcdoc="${rtcNoQuadro}"></iframe>\n<script src="app.js"></script>\n<script src="sonda.js"></script>`);
    zip.addFile('index.html', Buffer.from(index, 'utf8'));
    for (const rel of ['estilo.css', 'app.js', 'imagens/resistor.svg']) zip.addFile(rel, fs.readFileSync(path.join(FIXTURE, ...rel.split('/'))));
    zip.addFile('sonda.js', Buffer.from(sonda(udpPort, tcpPort), 'utf8'));
    for (const [name, data] of Object.entries(VARIANTES)) zip.addFile(name, data);
    zip.addFile('variante.js', Buffer.from(variante(udpPort), 'utf8'));
    for (const [name, data] of Object.entries(documentosXml(tcpPort))) {
        zip.addFile(name, Buffer.from(data, 'utf8'));
        zip.addFile(`refresh-${name.split('.').pop()}.html`, Buffer.from(refreshPara(name), 'utf8'));
    }
    return zip.toBuffer();
}

async function professorToken(request) {
    const res = await request.post('/api/session/admin-login', { data: { email: 'professor@teste.local', password: 'teste' } });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).sessionToken;
}

async function ligarPaginaWeb(request, udpPort, tcpPort) {
    const token = await professorToken(request);
    const material = await request.put(`/api/admin/material/${UNIT}`, {
        headers: { 'x-admin-session': token },
        data: { markdownText: TEXTO, courseId: COURSE, scope: 'course' },
    });
    expect(material.ok(), await material.text()).toBeTruthy();
    const upload = await request.post('/api/admin/upload', {
        headers: { 'x-admin-session': token },
        multipart: { apostilaKey: UNIT, file: { name: 'resistores.pagina-web.zip', mimeType: 'application/zip', buffer: paginaZip(udpPort, tcpPort) } },
    });
    expect(upload.ok(), await upload.text()).toBeTruthy();
    const arquivos = (await upload.json()).files || [];
    const novo = arquivos[arquivos.length - 1];
    expect(novo && novo.name).toBe('resistores.pagina-web.zip');
    ligados.push({ token, fileId: novo.id });
    // O ZIP deste teste é o único de página web na unidade (o que a unidade abre).
    expect(arquivos.filter((file) => /\.pagina-web\.zip$/.test(file.name || '')).map((file) => file.id)).toEqual([novo.id]);
}

// O quadro da página (o iframe de dentro), ainda no lugar, aberto na entrada.
function quadroDaPagina(page) {
    return page.frames().find((item) => !item.isDetached() && /\/pagina-web\/[^/]+\/index\.html$/.test(item.url()));
}

// "Recarregar" pede outro token e troca o quadro de fora (key = endereço novo), com o da
// página dentro. Espera o quadro de antes sair (junção F0c, e2e inteira): sem isso, o h1
// ainda conferia no quadro velho, o teste o achava em page.frames() e ele sumia no meio do
// evaluate ("Frame was detached"), ou a navegação de prova (com .catch) ia para um quadro que
// já tinha saído e a prova de ausência passava sem ter tentado nada. Vale o quadro de fora
// porque o de dentro, depois de uma navegação recusada, nem sempre está mais em /pagina-web/.
async function recarregarQuadro(page) {
    const antigo = await (await page.locator(FRAME).elementHandle()).contentFrame();
    expect(antigo, 'o quadro de fora antes do Recarregar').toBeTruthy();
    await page.getByRole('button', { name: 'Recarregar' }).click();
    await expect.poll(() => antigo.isDetached(), { message: 'o quadro de antes sai com o Recarregar', timeout: 15000 }).toBe(true);
}

// Tira da unidade os ZIPs que o teste ligou (POST /api/admin/material/delete-file).
async function desligarPaginasWeb(request) {
    while (ligados.length) {
        const { token, fileId } = ligados.pop();
        const res = await request.post('/api/admin/material/delete-file', {
            headers: { 'x-admin-session': token },
            data: { apostilaKey: UNIT, fileId },
        });
        expect(res.ok(), await res.text()).toBeTruthy();
    }
}

// Sem violação do axe na tela, com o contraste da faixa "Prova disponível" contado à parte
// (FAIXA_DA_PROVA). Os alvos dentro de um iframe vêm com o caminho do quadro e contam como da
// página.
async function esperarSemViolacoesForaDaFaixa(page, resultado) {
    esperarSemViolacoes(resultado, { ignorar: ['color-contrast'] });
    const regra = resultado.violacoes.find((violacao) => violacao.id === 'color-contrast');
    const naFaixa = regra ? await page.evaluate(({ lista, faixa }) => lista.filter((alvo) => {
        try {
            const elemento = document.querySelector(alvo);
            return !!(elemento && elemento.closest(faixa));
        } catch {
            return false;
        }
    }).length, { lista: regra.alvos, faixa: FAIXA_DA_PROVA }) : 0;
    const total = regra ? regra.nos : 0;
    expect(total - naFaixa, `Contraste da tela (fora da faixa "Prova disponível") em ${descreverResultado(resultado)}`).toBe(0);
    expect(naFaixa, `Contraste da faixa "Prova disponível" acima da dívida em ${descreverResultado(resultado)}`)
        .toBeLessThanOrEqual(DIVIDA_CONTRASTE_FAIXA_PROVA[resultado.tema]);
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

test.afterEach(async ({ request }) => {
    await desligarPaginasWeb(request);
});

test('[UC-MATERIAL-107] a página web abre isolada: sem API, cookies, armazenamento, janela de cima nem internet; o exercício funciona e o progresso válido é gravado', async ({ browser, request }) => {
    test.setTimeout(120000);
    // Ouvinte UDP local: o WebRTC da página (STUN/TURN) não pode chegar nele.
    const udp = dgram.createSocket('udp4');
    const pacotesUdp = [];
    udp.on('message', (msg, rinfo) => pacotesUdp.push(`${rinfo.address}:${rinfo.port} ${msg.length} bytes`));
    await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
    // Ouvinte TCP local: o <link rel="prerender"> (e qualquer pedido HTTP) não pode chegar nele.
    const conexoesTcp = [];
    const pedidosTcp = [];
    const tcp = net.createServer((socket) => {
        conexoesTcp.push(Date.now());
        let dados = '';
        socket.on('data', (chunk) => {
            dados += chunk;
            if (dados.includes('\r\n')) { pedidosTcp.push(dados.split('\r\n')[0]); socket.destroy(); }
        });
        socket.on('error', () => {});
    });
    await new Promise((resolve) => tcp.listen(0, '127.0.0.1', resolve));
    await ligarPaginaWeb(request, udp.address().port, tcp.address().port);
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
        for (const chave of ['webrtc', 'webrtcApagar', 'quadro', 'webrtcQuadro', 'webrtcIndice', 'quadroHtml', 'quadroNS']) {
            expect(sonda[chave], `${chave}: ${sonda[chave]}`).toMatch(/^erro:/);
        }
        // <link rel="prerender"> por todos os caminhos do programa: recusado.
        for (const chave of ['prerender', 'prerenderAtributo', 'prerenderRelList', 'prerenderAttr', 'prerenderHtml', 'prerenderXml', 'prerenderDocumento', 'prerenderEntidade', 'quadroEntidade']) {
            expect(sonda[chave], `${chave}: ${sonda[chave]}`).toMatch(/^erro:/);
        }
        // O legítimo continua (rodada 4): CSS com ':link' e XML de dados pelo DOMParser.
        expect(sonda.cssLink).toBe('ok:ok');
        expect(sonda.xmlDados).toBe('ok:7');
        // A marcação estática chegou desligada (x-link, x-iframe), e a folha de estilo ficou.
        expect(await frame.locator('link[rel~="prerender"], iframe').count()).toBe(0);
        expect(await frame.locator('x-link, x-iframe').count()).toBe(2);
        await expect(frame.locator('link[rel="stylesheet"][href="estilo.css"]')).toHaveCount(1);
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
            const quadro = quadroDaPagina(page);
            expect(quadro, 'o quadro da página').toBeTruthy();
            await quadro.evaluate((url) => { location.href = url; }).catch(() => {});
            // pausa necessária: prova de ausência; a navegação recusada não muda estado nenhum
            // que dê para esperar, e o pedido para fora teria de sair dentro deste tempo.
            await page.waitForTimeout(1500);
            await recarregarQuadro(page);
        }
        expect(pedidos.filter((url) => /youtube|vimeo|\/api\/student\/progress/.test(url))).toEqual([]);
        expect(page.url()).toContain(`/aluno/modulos?unidade=${UNIT}`);

        // Rodada 3: comentário que o navegador fecha cedo e prólogo em ISO-2022-JP. O <script>
        // antes da guarda não chega ao navegador (o servidor reescreve o começo), e o WebRTC
        // não existe na página.
        for (const nome of Object.keys(VARIANTES)) {
            await expect(frame.locator('h1')).toHaveText('Resistores e a lei de Ohm', { timeout: 15000 });
            const quadro = quadroDaPagina(page);
            await quadro.evaluate((arquivo) => { location.href = arquivo; }, nome);
            await expect(frame.locator('#r')).toHaveText('sem-rtc', { timeout: 15000 });
            await recarregarQuadro(page);
        }

        // Rodada 4: o SVG continua valendo como imagem (o anexo não conta para o <img>).
        await expect(frame.locator('h1')).toHaveText('Resistores e a lei de Ohm', { timeout: 15000 });
        for (const imagem of ['imagens/resistor.svg', 'prerender.svg']) {
            expect(await frame.locator(`img[src="${imagem}"]`).evaluate((img) => img.complete && img.naturalWidth), imagem).toBeGreaterThan(0);
        }
        // Rodada 4: documento XML com <link rel="prerender"> estático, aberto como página por uma
        // página sem programa (meta refresh) e pelo programa (location.href). Nada chega ao
        // ouvinte TCP (conferido no fim); o XHTML abre como HTML e o SVG e o XML não abrem.
        const respostasXml = [];
        page.on('response', (res) => {
            const nome = (/\/pagina-web\/[^/]+\/(prerender\.\w+)$/.exec(res.url()) || [])[1];
            if (nome) respostasXml.push(`${nome} ${res.headers()['content-type']} ${res.headers()['content-disposition'] || '-'}`);
        });
        for (const nome of Object.keys(documentosXml(0))) {
            for (const modo of ['refresh', 'programa']) {
                await expect(frame.locator('h1')).toHaveText('Resistores e a lei de Ohm', { timeout: 15000 });
                const quadro = quadroDaPagina(page);
                const destino = modo === 'refresh' ? `refresh-${nome.split('.').pop()}.html` : nome;
                await quadro.evaluate((arquivo) => { location.href = arquivo; }, destino);
                // pausa necessária: prova de ausência; o download recusado (SVG e XML) não muda
                // estado nenhum, e o prerender teria de chegar ao ouvinte dentro deste tempo.
                await page.waitForTimeout(2500);
                if (nome.endsWith('.xhtml')) {
                    // Lido como HTML: abre, com o <link> desligado pelo servidor (x-link).
                    await expect(frame.locator('#r')).toHaveText('xhtml');
                    expect(await frame.locator('link[rel~="prerender"]').count()).toBe(0);
                    expect(await frame.locator('x-link').count()).toBe(1);
                } else {
                    // Anexo: o quadro não sai da página que pediu (o download é recusado).
                    const atual = page.frames().find((item) => /\/pagina-web\//.test(item.url()));
                    expect(atual.url()).not.toMatch(/prerender\.(svg|xml)$/);
                }
                await recarregarQuadro(page);
            }
        }
        // O aviso de resposta de um download recusado pode chegar atrasado ou não chegar: vale
        // o conjunto (cada documento pedido e sempre com estes cabeçalhos).
        expect([...new Set(respostasXml)].sort()).toEqual([
            'prerender.svg image/svg+xml; charset=utf-8 attachment',
            'prerender.xhtml text/html; charset=utf-8 -',
            'prerender.xml application/xml; charset=utf-8 attachment',
        ]);
        expect(pedidosTcp).toEqual([]);

        // Risco que continua (documentado no GUIA_MATERIAL_WEB.md): a página leva o próprio
        // quadro para o ouvinte TCP. O quadro de fora recusa a navegação, mas o Chromium já
        // abriu a conexão (DNS e TCP) antes; nenhum pedido HTTP sai (nem o caminho com dados).
        await expect(frame.locator('h1')).toHaveText('Resistores e a lei de Ohm', { timeout: 15000 });
        const conexoesAntes = conexoesTcp.length;
        const quadroFinal = quadroDaPagina(page);
        await quadroFinal.evaluate((porta) => { location.href = `http://127.0.0.1:${porta}/navegar?d=segredo`; }, tcp.address().port).catch(() => {});
        // pausa necessária: prova de ausência; nenhum pedido HTTP pode chegar ao ouvinte, e a
        // conexão aberta (o risco que continua) é contada depois deste tempo.
        await page.waitForTimeout(2000);
        test.info().annotations.push({ type: 'risco que continua', description: `conexões TCP abertas sem pedido ao navegar o quadro: ${conexoesTcp.length - conexoesAntes}` });

        // Nenhum pacote UDP do WebRTC chegou ao ouvinte local (a sonda rodou a cada recarga),
        // nem pedido HTTP nenhum ao ouvinte TCP (prerender estático e do programa, documento
        // XML aberto como página, navegação).
        expect(pacotesUdp).toEqual([]);
        expect(pedidosTcp).toEqual([]);
    } finally {
        await context.close();
        udp.close();
        tcp.close();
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

        for (const resultado of await auditarTemas(page, 'Página web no leitor (375 px)')) await esperarSemViolacoesForaDaFaixa(page, resultado);
    } finally {
        await context.close();
    }
});
