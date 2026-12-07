// "Materiais deste módulo" no leitor do aluno (fase 4, AG11; G3-L4 do desenho: L4U e a
// contradição X11 do plano). O PDF e os anexos da situação de aprendizagem chegam ao aluno
// pela Biblioteca do curso, sem rota nova: o professor envia à Biblioteca um PDF e uma
// planilha no módulo FECOP e um PDF no módulo FUTEC, e o aluno num celular de 375 px abre
// uma unidade do FECOP:
// - o cartão lista só os itens do FECOP (os dois enviados e o link da demonstração), não o
//   do FUTEC nem os de outros módulos;
// - o PDF abre no leitor de PDF do navegador numa nova aba (o servidor manda inline com
//   ?preview=1), "Baixar" e a planilha vêm como anexo; o link de fora abre em nova aba;
// - os links entram no Tab com nome, nada rola para o lado e o axe não acha violação no
//   cartão nos temas claro e escuro.
// O caso do PDF precisa do leitor de PDF do navegador (o Chromium completo do
// playwright.config.js): sem ele reprova logo no começo, dizendo por quê.
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes } = require('./support/acessibilidade');
const { exigirLeitorDePdf } = require('./support/navegador');

const COURSE = 'curso_legacy_01';
const UNIT = 'Apostila_FECOP_5';
const MOBILE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
// O que este spec envia à Biblioteca do curso. O /api/test/seed refaz só os itens seed_lib_*:
// o resto fica no servidor de teste, que é o mesmo da nova tentativa (retries do CI) e dos
// specs seguintes. Por isso o spec apaga os seus antes de cada caso (sobra de uma tentativa
// que caiu no meio) e no fim.
const MATERIAIS_DO_SPEC = ['SA5 roteiro em PDF', 'Planilha de contas', 'PDF de outro módulo'];

async function professorToken(request) {
    const res = await request.post('/api/session/admin-login', { data: { email: 'professor@teste.local', password: 'teste' } });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).sessionToken;
}

async function enviarMaterial(request, token, { arquivo, mimeType, buffer, nome, moduleId, descricao = '' }) {
    const res = await request.post('/api/admin/library/upload', {
        headers: { 'x-admin-session': token },
        multipart: {
            file: { name: arquivo, mimeType, buffer },
            courseId: COURSE,
            moduleId,
            name: nome,
            description: descricao,
            scope: 'course',
        },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).entry;
}

async function apagarMateriaisDoSpec(request) {
    const token = await professorToken(request);
    const res = await request.get(`/api/admin/library?courseId=${COURSE}`, { headers: { 'x-admin-session': token } });
    expect(res.ok(), await res.text()).toBeTruthy();
    const sobras = (await res.json()).filter(item => MATERIAIS_DO_SPEC.includes(item.name) && !String(item.id).startsWith('seed_lib_'));
    for (const item of sobras) {
        const apagar = await request.post('/api/admin/library/delete', { headers: { 'x-admin-session': token }, data: { id: item.id, courseId: COURSE, scope: 'course' } });
        expect(apagar.ok(), await apagar.text()).toBeTruthy();
    }
}

// Login pelo formulário: o acesso rápido refaz a semente.
async function entrarComoAluno(browser) {
    const context = await browser.newContext(MOBILE);
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByLabel('E-mail ou matrícula').fill('aluno@teste.local');
    await page.getByLabel('Senha', { exact: true }).fill('teste');
    await page.getByRole('button', { name: 'Entrar como aluno' }).click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
    return { context, page };
}

test.beforeEach(async ({ request }) => {
    await request.post('/api/test/seed');
    await apagarMateriaisDoSpec(request);
});

test.afterEach(async ({ request }) => {
    await apagarMateriaisDoSpec(request);
});

test('[UC-PACOTE-006] "Materiais deste módulo": só a Biblioteca do módulo, PDF em nova aba, baixar, teclado e axe a 375 px', async ({ browser, request }) => {
    test.setTimeout(120000);
    const token = await professorToken(request);
    await enviarMaterial(request, token, { arquivo: 'sa5-roteiro.pdf', mimeType: 'application/pdf', buffer: PDF, nome: 'SA5 roteiro em PDF', moduleId: 'FECOP', descricao: 'Roteiro da prática de domínio.' });
    await enviarMaterial(request, token, { arquivo: 'sa5-contas.csv', mimeType: 'text/csv', buffer: Buffer.from('nome;grupo\nana;alunos\n'), nome: 'Planilha de contas', moduleId: 'FECOP' });
    await enviarMaterial(request, token, { arquivo: 'futec.pdf', mimeType: 'application/pdf', buffer: PDF, nome: 'PDF de outro módulo', moduleId: 'FUTEC' });

    const { context, page } = await entrarComoAluno(browser);
    try {
        await exigirLeitorDePdf(page);
        await page.goto(`/aluno/modulos?unidade=${UNIT}`);
        await expect(page.locator('article.prose-iclass')).toBeVisible({ timeout: 15000 });
        const cartao = page.getByTestId('materiais-do-modulo');
        await expect(cartao.getByRole('heading', { name: 'Materiais deste módulo' })).toBeVisible({ timeout: 15000 });

        // Só o FECOP: os dois enviados e o link da demonstração (seed_lib_3), em ordem de nome.
        const itens = cartao.getByRole('listitem');
        await expect(itens).toHaveCount(3);
        await expect(itens.nth(0)).toContainText('Introdução ao Active Directory');
        await expect(itens.nth(1)).toContainText('Planilha de contas');
        await expect(itens.nth(2)).toContainText('SA5 roteiro em PDF');
        await expect(cartao).toContainText('Roteiro da prática de domínio.');
        await expect(cartao).not.toContainText('PDF de outro módulo');
        await expect(cartao).not.toContainText('Guia de comandos do Linux');

        // PDF: nova aba com o leitor do navegador (inline); "Baixar" e a planilha como anexo.
        const pdf = cartao.getByRole('link', { name: 'SA5 roteiro em PDF (PDF, abre em nova aba)' });
        await expect(pdf).toHaveAttribute('target', '_blank');
        await expect(pdf).toHaveAttribute('rel', 'noopener noreferrer');
        const baixar = cartao.getByRole('link', { name: 'Baixar SA5 roteiro em PDF' });
        const planilha = cartao.getByRole('link', { name: 'Planilha de contas (Planilha, baixar arquivo)' });
        const respostas = await page.evaluate(async (hrefs) => Promise.all(hrefs.map(async (href) => {
            const res = await fetch(href);
            // Lê o corpo inteiro: a resposta aberta deixa a rede ocupada (e o axe espera a rede parar).
            const bytes = (await res.arrayBuffer()).byteLength;
            return { status: res.status, bytes, tipo: res.headers.get('content-type'), disposicao: res.headers.get('content-disposition') || '' };
        })), [await pdf.getAttribute('href'), await baixar.getAttribute('href'), await planilha.getAttribute('href')]);
        expect(respostas[0].status, JSON.stringify(respostas)).toBe(200);
        expect(respostas[0].tipo).toContain('application/pdf');
        expect(respostas[0].disposicao).not.toContain('attachment');
        expect(respostas[0].bytes).toBe(PDF.length);
        expect(respostas[1].status, JSON.stringify(respostas)).toBe(200);
        expect(respostas[1].disposicao).toContain('attachment');
        expect(respostas[2].status, JSON.stringify(respostas)).toBe(200);
        expect(respostas[2].disposicao).toContain('attachment');

        const [aba] = await Promise.all([context.waitForEvent('page'), pdf.click()]);
        // A aba nasce em about:blank e vai para o PDF (o leitor de PDF não dispara o load).
        await expect.poll(() => aba.url(), { timeout: 10000 }).toContain('preview=1');
        await aba.close();

        // Link de fora (da demonstração): nova aba, sem "Baixar".
        const site = cartao.getByRole('link', { name: 'Introdução ao Active Directory (Link, abre em nova aba)' });
        await expect(site).toHaveAttribute('target', '_blank');
        await expect(cartao.getByRole('link', { name: /^Baixar Introdução/ })).toHaveCount(0);

        // Teclado: Tab passa pelos links do cartão em ordem, com o anel de foco à vista.
        await site.focus();
        await page.keyboard.press('Tab');
        await expect(planilha).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(pdf).toBeFocused();
        const anel = await pdf.evaluate((el) => { const s = getComputedStyle(el); return `${s.outlineStyle} ${s.outlineWidth} ${s.boxShadow}`; });
        expect(anel).not.toMatch(/^none 0px none$/);
        await page.keyboard.press('Tab');
        await expect(baixar).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(cartao.getByRole('link', { name: 'Ver tudo na Biblioteca' })).toBeFocused();

        // Nem a página nem o <main> rolam para o lado.
        const larguras = await page.evaluate(() => {
            const main = document.querySelector('main');
            return { doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth], main: [main.scrollWidth, main.clientWidth] };
        });
        expect(larguras.doc[0], JSON.stringify(larguras)).toBeLessThanOrEqual(larguras.doc[1]);
        expect(larguras.main[0], JSON.stringify(larguras)).toBeLessThanOrEqual(larguras.main[1]);

        for (const resultado of await auditarTemas(page, 'Materiais deste módulo a 375 px', { incluir: ['[data-testid="materiais-do-modulo"]'] })) {
            esperarSemViolacoes(resultado);
        }

        // "Ver tudo na Biblioteca" leva à página Biblioteca.
        await cartao.getByRole('link', { name: 'Ver tudo na Biblioteca' }).click();
        await expect(page).toHaveURL(/\/aluno\/biblioteca$/);
        await expect(page.getByRole('heading', { name: 'Biblioteca', level: 1 })).toBeVisible();
    } finally {
        await context.close();
    }
});

// Revisão do AG11: com a Biblioteca fora do ar, "Tentar de novo" pelo teclado não pode
// derrubar o foco no <body>. O cartão fica montado durante a releitura (botão ocupado, com
// o foco), o aviso sai numa região de status e, quando a lista chega, o foco vai ao título.
test('[UC-PACOTE-006] "Materiais deste módulo" com erro: "Tentar de novo" pelo teclado mantém o foco e anuncia o estado', async ({ browser }) => {
    test.setTimeout(120000);
    const { context, page } = await entrarComoAluno(browser);
    try {
        let pedidos = 0;
        let soltar;
        const segura = new Promise((resolve) => { soltar = resolve; });
        await page.route('**/api/student/library?*', async (route) => {
            pedidos += 1;
            if (pedidos === 1 || pedidos === 2) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'fora do ar' }) });
            await segura;
            return route.continue();
        });
        await page.goto(`/aluno/modulos?unidade=${UNIT}`);
        await expect(page.locator('article.prose-iclass')).toBeVisible({ timeout: 15000 });
        const cartao = page.getByTestId('materiais-do-modulo');
        const aviso = cartao.getByRole('status');
        await expect(aviso).toHaveText('Não foi possível carregar os materiais deste módulo. Eles também ficam na Biblioteca.', { timeout: 15000 });
        for (const resultado of await auditarTemas(page, 'Materiais deste módulo com erro a 375 px', { incluir: ['[data-testid="materiais-do-modulo"]'] })) {
            esperarSemViolacoes(resultado);
        }

        // Falha de novo: o foco fica no botão e o aviso volta.
        const botao = cartao.getByRole('button', { name: 'Tentar de novo' });
        await botao.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => pedidos).toBe(2);
        await expect(aviso).toHaveText(/Não foi possível carregar/);
        await expect(botao).toBeFocused();

        // Releitura pendente: cartão na tela, botão ocupado e ainda com o foco.
        await page.keyboard.press('Enter');
        await expect(aviso).toHaveText('Carregando os materiais deste módulo de novo...');
        await expect(botao).toHaveAttribute('aria-busy', 'true');
        await expect(botao).toBeFocused();
        await page.keyboard.press('Enter');
        expect(pedidos).toBe(3);

        // A lista chega: o foco vai ao título do cartão (não ao <body>).
        soltar();
        await expect(cartao.getByRole('listitem').first()).toBeVisible({ timeout: 15000 });
        await expect(cartao.getByRole('heading', { name: 'Materiais deste módulo' })).toBeFocused();
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
        // O próximo Tab segue para o primeiro link do cartão.
        await page.keyboard.press('Tab');
        await expect(cartao.getByRole('listitem').first().getByRole('link').first()).toBeFocused();
    } finally {
        await context.close();
    }
});
