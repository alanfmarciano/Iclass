// Legenda e transcrição do vídeo da Biblioteca (fase 4, A11; CRIT-09, G2-S12 do desenho),
// no navegador de verdade, com a CSP do IClass ligada:
// - o professor vê "Sem legenda" no vídeo enviado, abre "Legenda e transcrição", escolhe um
//   .srt salvo no Windows (Windows-1252, fim de linha CRLF) e envia pelo teclado; o selo vira
//   "Com legenda" e o foco volta ao botão de enviar (não fica no body); trocar a legenda
//   pergunta antes; escreve a transcrição e salva, com o foco no campo; Esc fecha e o foco
//   volta ao botão; o axe não acha violação no diálogo nos temas claro e escuro;
// - o aluno num celular de 375 px abre o vídeo: a legenda chega pela API e entra como
//   <track kind="captions"> por um endereço blob: (a CSP libera media-src blob:), ligada e
//   com as falas lidas pelo próprio Chromium, com o acento certo; "Ver transcrição" abre a
//   transcrição pelo teclado; nada rola para o lado e o axe não acha violação (claro e escuro).
// O vídeo enviado é removido no fim (a semente não tem vídeo enviado).
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes } = require('./support/acessibilidade');

const COURSE = 'curso_legacy_01';
const MOBILE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
// Basta a assinatura do MP4 (o envio confere o "ftyp"): o <track> carrega mesmo com o vídeo
// que não toca, e o teste não depende de um arquivo de vídeo no repositório.
const VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(64)]);
const SRT_WINDOWS = Buffer.from('1\r\n00:00:00,500 --> 00:00:04,000\r\nAtenção à rede\r\n\r\n2\r\n00:00:04,000 --> 00:00:08,000\r\n<font color="red">Cabo</font> & conector\r\n', 'latin1');
const TRANSCRICAO = 'Atenção à rede. Cabo e conector: como crimpar o RJ-45.';
const VTT_NOVO = Buffer.from('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nLegenda nova\n', 'utf8');

// Quem tem o foco: o botão travado enquanto o pedido roda perdia o foco para o body.
async function focado(page) {
    return page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return 'BODY';
        return `${el.tagName}:${el.id || el.getAttribute('aria-label') || el.textContent.trim()}`;
    });
}

async function professorToken(request) {
    const res = await request.post('/api/session/admin-login', { data: { email: 'professor@teste.local', password: 'teste' } });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).sessionToken;
}

async function enviarVideo(request, token, nome) {
    const res = await request.post('/api/admin/library/upload', {
        headers: { 'x-admin-session': token },
        multipart: { file: { name: 'aula-redes.mp4', mimeType: 'video/mp4', buffer: VIDEO }, courseId: COURSE, name: nome, scope: 'course' },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).entry;
}

async function removerVideo(request, token, entry) {
    if (!entry) return;
    await request.post('/api/admin/library/delete', { headers: { 'x-admin-session': token }, data: { id: entry.id, courseId: COURSE, scope: 'course', force: true } });
}

// A legenda que o aluno recebe (text/vtt).
async function legendaDoAluno(request, entry) {
    const aluno = await request.post('/api/student/login', { data: { email: 'aluno@teste.local', password: 'teste' } });
    expect(aluno.ok(), await aluno.text()).toBeTruthy();
    const vtt = await request.get(`/api/student/library/${encodeURIComponent(entry.id)}/legenda?courseId=${COURSE}&studentClass=1DES`, {
        headers: { 'x-session-token': (await aluno.json()).sessionToken },
    });
    expect(vtt.status(), await vtt.text()).toBe(200);
    expect(vtt.headers()['content-type']).toMatch(/^text\/vtt/);
    return vtt.text();
}

// Login pelo formulário: o acesso rápido refaz a semente (e o vídeo enviado sumiria).
async function entrarComoProfessor(browser) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByRole('button', { name: 'Instrutor', exact: true }).click();
    await page.getByLabel('E-mail').fill('professor@teste.local');
    await page.getByLabel('Senha').fill('teste');
    await page.getByRole('button', { name: /Entrar como instrutor/ }).click();
    const gate = page.getByRole('heading', { name: 'Selecione o curso e a turma' });
    await expect(gate.or(page.getByRole('link', { name: 'Provas', exact: true }))).toBeVisible({ timeout: 15000 });
    if (await gate.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma 1DES$/ }).first().click();
    }
    await expect(page.getByRole('link', { name: 'Provas', exact: true })).toBeVisible({ timeout: 15000 });
    return { context, page };
}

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
});

test('[UC-MATERIAL-207] professor: "Sem legenda", envia o .srt do Windows, salva a transcrição, Esc devolve o foco e o axe passa', async ({ browser, request }) => {
    test.setTimeout(120000);
    const token = await professorToken(request);
    const nome = 'Aula gravada de redes';
    const entry = await enviarVideo(request, token, nome);
    const { context, page } = await entrarComoProfessor(browser);
    const erros = [];
    page.on('console', (msg) => { if (msg.type() === 'error') erros.push(msg.text()); });
    try {
        await page.goto('/biblioteca');
        const editar = page.locator(`#lib-editar-${entry.id}`);
        await expect(editar).toBeVisible({ timeout: 15000 });
        const cartao = editar.locator('xpath=ancestor::div[contains(@class, "p-4")][1]');
        await expect(cartao.getByText('Sem legenda', { exact: true })).toBeVisible();

        const abrir = cartao.getByRole('button', { name: `Legenda e transcrição de ${nome}` });
        await abrir.focus();
        await page.keyboard.press('Enter');
        const dialogo = page.getByRole('dialog', { name: 'Legenda e transcrição' });
        await expect(dialogo).toBeVisible();
        await expect(dialogo).toContainText('Este vídeo ainda não tem legenda.');
        for (const resultado of await auditarTemas(page, 'Biblioteca: diálogo da legenda')) esperarSemViolacoes(resultado);

        await page.getByTestId('lib-legenda-arquivo-input').setInputFiles({ name: 'aula-redes.srt', mimeType: 'application/x-subrip', buffer: SRT_WINDOWS });
        await expect(dialogo).toContainText('aula-redes.srt');
        const enviar = dialogo.locator('#lib-legenda-enviar');
        await expect(enviar).toHaveText('Enviar legenda');
        await enviar.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByText('Legenda enviada.', { exact: true })).toBeVisible({ timeout: 15000 });
        await expect(dialogo).toContainText('Legenda: aula-redes.srt, 2 falas');
        await expect(cartao.getByText('Com legenda', { exact: true })).toBeVisible();
        await expect(cartao.getByText('Sem legenda', { exact: true })).toHaveCount(0);
        // O botão fica travado enquanto envia; no fim, o foco volta a ele (antes ficava no body).
        await expect(enviar).toHaveText('Enviar a nova legenda');
        await expect(enviar).toBeFocused();
        expect(await focado(page)).toBe('BUTTON:lib-legenda-enviar');
        // O servidor guardou o WebVTT convertido, com o acento lido do Windows-1252 pela tela.
        expect(await legendaDoAluno(request, entry)).toBe('WEBVTT\n\n00:00:00.500 --> 00:00:04.000\nAtenção à rede\n\n00:00:04.000 --> 00:00:08.000\nCabo &amp; conector\n');

        // Trocar a legenda pergunta antes (a de agora não fica guardada); Esc não troca.
        await page.getByTestId('lib-legenda-arquivo-input').setInputFiles({ name: 'nova.vtt', mimeType: 'text/vtt', buffer: VTT_NOVO });
        await enviar.focus();
        await page.keyboard.press('Enter');
        const trocar = page.getByRole('dialog', { name: `Trocar a legenda de “${nome}”?` });
        await expect(trocar).toContainText('A de agora (aula-redes.srt) não fica guardada');
        await page.keyboard.press('Escape');
        await expect(trocar).toBeHidden();
        await expect(dialogo).toContainText('Legenda: aula-redes.srt, 2 falas');
        await expect(enviar).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(trocar).toBeVisible();
        await trocar.getByRole('button', { name: 'Trocar a legenda' }).focus();
        await page.keyboard.press('Enter');
        await expect(trocar).toBeHidden({ timeout: 15000 });
        await expect(dialogo).toContainText('Legenda: nova.vtt, 1 fala');
        await expect(enviar).toBeFocused();

        const campo = dialogo.getByRole('textbox', { name: 'Transcrição do vídeo' });
        await campo.fill(TRANSCRICAO);
        await dialogo.getByRole('button', { name: 'Salvar transcrição' }).focus();
        await page.keyboard.press('Enter');
        await expect(page.getByText('Transcrição salva.', { exact: true })).toBeVisible({ timeout: 15000 });
        await expect(cartao.getByText('Com transcrição', { exact: true })).toBeVisible();
        // "Salvar transcrição" fica travado (nada mudou): o foco vai para o campo.
        await expect(dialogo.getByRole('button', { name: 'Salvar transcrição' })).toBeDisabled();
        await expect(campo).toBeFocused();
        for (const resultado of await auditarTemas(page, 'Biblioteca: diálogo com legenda e transcrição')) esperarSemViolacoes(resultado);
        await campo.focus();

        await page.keyboard.press('Escape');
        await expect(dialogo).toBeHidden();
        await expect(abrir).toBeFocused();

        expect(await legendaDoAluno(request, entry)).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nLegenda nova\n');
        expect(erros).toEqual([]);
    } finally {
        await context.close();
        await removerVideo(request, token, entry);
    }
});

test('[UC-MATERIAL-206] aluno a 375 px: a legenda entra no player por blob:, ligada, com o acento certo; "Ver transcrição" pelo teclado; axe', async ({ browser, request }) => {
    test.setTimeout(120000);
    const token = await professorToken(request);
    const nome = 'Aula com legenda';
    const entry = await enviarVideo(request, token, nome);
    try {
        const legenda = await request.put(`/api/admin/library/${entry.id}/legenda`, {
            headers: { 'x-admin-session': token },
            data: { nomeArquivo: 'aula.srt', conteudo: SRT_WINDOWS.toString('latin1') },
        });
        expect(legenda.ok(), await legenda.text()).toBeTruthy();
        const transcricao = await request.put(`/api/admin/library/${entry.id}/transcricao`, { headers: { 'x-admin-session': token }, data: { transcricao: TRANSCRICAO } });
        expect(transcricao.ok(), await transcricao.text()).toBeTruthy();

        const { context, page } = await entrarComoAluno(browser);
        const erros = [];
        page.on('console', (msg) => { if (msg.type() === 'error') erros.push(msg.text()); });
        try {
            await page.goto(`/aluno/biblioteca?material=${encodeURIComponent(entry.id)}`);
            const dialogo = page.getByRole('dialog', { name: nome });
            await expect(dialogo).toBeVisible({ timeout: 15000 });
            const track = dialogo.locator('video track[kind="captions"]');
            await expect(track).toHaveAttribute('src', /^blob:/, { timeout: 15000 });
            await expect(track).toHaveAttribute('srclang', 'pt');
            await expect(track).toHaveAttribute('label', 'Português');
            // O Chromium leu o WebVTT (readyState 2 = carregado) e a legenda nasce ligada.
            await expect.poll(() => track.evaluate((el) => el.readyState), { timeout: 15000 }).toBe(2);
            const faixa = await track.evaluate((el) => ({ mode: el.track.mode, falas: Array.from(el.track.cues || []).map((cue) => cue.text) }));
            expect(faixa.mode).toBe('showing');
            expect(faixa.falas).toEqual(['Atenção à rede', 'Cabo &amp; conector']);

            const botao = dialogo.getByRole('button', { name: 'Ver transcrição' });
            await expect(botao).toHaveAttribute('aria-expanded', 'false');
            await botao.focus();
            await page.keyboard.press('Enter');
            const regiao = dialogo.getByRole('region', { name: `Transcrição de ${nome}` });
            await expect(regiao).toContainText(TRANSCRICAO);
            await expect(dialogo.getByRole('button', { name: 'Esconder transcrição' })).toHaveAttribute('aria-expanded', 'true');

            const lateral = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            expect(lateral).toBeLessThanOrEqual(0);
            for (const resultado of await auditarTemas(page, 'Biblioteca do aluno: vídeo com legenda')) esperarSemViolacoes(resultado);
            expect(erros).toEqual([]);
        } finally {
            await context.close();
        }
    } finally {
        await removerVideo(request, token, entry);
    }
});
