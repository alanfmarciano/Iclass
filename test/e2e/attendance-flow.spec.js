const { test, expect } = require('@playwright/test');

async function loginAdmin(page) {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Administrador', exact: true }).click();
    // Seed + login assíncronos podem passar dos 5s padrão sob carga (ver visual-layout).
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:3132\/$/, { timeout: 15000 });
}

async function loginAdminAndEnterWorkspace(page) {
    await loginAdmin(page);
    // A escolha de curso e turma aparece depois que a lista de cursos chega: espera ela
    // ou o menu da turma antes de decidir (olhar uma vez só dependia do tempo do login).
    const gate = page.getByRole('heading', { name: 'Selecione o curso e a turma' });
    await expect(gate.or(page.getByRole('link', { name: 'Chamada', exact: true }))).toBeVisible({ timeout: 15000 });
    if (await gate.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma/ }).first().click();
    }
}

test.beforeEach(async ({ request }) => {
    await request.post('/api/test/seed');
});

test('[UC-PRESENCA-001] administrador consulta disciplinas e edita a grade da turma', async ({ page }) => {
    test.setTimeout(60000);
    await loginAdmin(page);
    await page.getByRole('link', { name: 'Cursos e turmas', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Cursos e turmas', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Disciplinas', exact: true }).click();
    const disciplinas = page.getByRole('dialog', { name: 'Disciplinas do curso' });
    await expect(disciplinas.getByLabel('Nome da disciplina')).toHaveCount(3);
    await expect(disciplinas.getByLabel('Nome da disciplina').first()).toHaveValue('Fundamentos de TI');
    await disciplinas.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await page.getByRole('button', { name: 'Editar turma 1DES', exact: true }).click();
    const turma = page.getByRole('dialog', { name: 'Editar turma' });
    await expect(turma.getByRole('heading', { name: 'Presença e grade horária' })).toBeVisible();
    await expect(turma.getByLabel('Tolerância de atraso (min)')).toHaveValue('15');
    await expect(turma.getByLabel('Limiar de risco (%)')).toHaveValue('75');
    await expect(turma.getByLabel('Início da 1ª aula de Segunda')).toHaveValue('08:00');
    await expect(turma.getByLabel('Disciplina da 1ª aula de Segunda')).toHaveValue('FUTEC');
});

test('[UC-PRESENCA-002] chamada por aula salva justificativa abonada e a restaura', async ({ page }) => {
    await loginAdminAndEnterWorkspace(page);
    await page.getByRole('link', { name: 'Chamada', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Chamada', exact: true })).toBeVisible();

    await page.getByLabel('Data').fill('2026-07-13');
    await expect(page.getByText('Aulas do dia:')).toBeVisible();
    await expect(page.getByText('Fundamentos de TI', { exact: false }).first()).toBeVisible();

    // A linha do aluno é o bloco que contém o grupo de status dele (independe do espaçamento da lista).
    const alice = page.locator('div.flex.flex-col.gap-2').filter({ has: page.getByRole('radiogroup', { name: 'Status de Alice Aluna' }) });
    await expect(alice).toHaveCount(1);
    // UI atual: status é um grupo de rádios; "abonar" é um botão que alterna o texto.
    await alice.getByRole('radio', { name: 'Justificado' }).click();
    await alice.getByPlaceholder('Justificativa, motivo, observações…').fill('Atestado conferido pela secretaria');
    await alice.getByRole('button', { name: 'Não abona falta' }).click();
    await expect(alice.getByRole('button', { name: 'Abona falta', exact: true })).toBeVisible();

    const saved = page.waitForResponse(response => (
        response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/admin/attendance/bulk'
    ));
    // UI atual: "Concluir chamada" abre um resumo e confirma no diálogo.
    await page.getByRole('button', { name: 'Concluir chamada', exact: true }).click();
    const conclusao = page.getByRole('dialog', { name: 'Concluir chamada?' });
    await expect(conclusao).toBeVisible();
    await conclusao.getByRole('button', { name: 'Concluir chamada', exact: true }).click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect((await response.json()).saved).toBeGreaterThanOrEqual(12);

    await expect(alice.getByPlaceholder('Justificativa, motivo, observações…')).toHaveValue('Atestado conferido pela secretaria');
    await expect(alice.getByRole('button', { name: 'Abona falta', exact: true })).toBeVisible();
    await expect(alice.getByRole('radio', { name: 'Justificado' })).toHaveAttribute('aria-checked', 'true');
});

// Diário de classe na Chamada (B11 / P4-S7, FUN-09): o conteúdo de cada aula salva sozinho
// e volta ao reabrir a data; Exportar CSV pede o período e manda o curso.
test('[UC-DIARIO-001] conteúdo das aulas salva sozinho e volta ao reabrir a data; [UC-DIARIO-003] exportar pede o período', async ({ page }) => {
    test.setTimeout(60000);
    await loginAdminAndEnterWorkspace(page);
    await page.getByRole('link', { name: 'Chamada', exact: true }).click();
    await page.getByLabel('Data').fill('2026-07-13');
    const bloco = page.getByRole('region', { name: 'Conteúdo das aulas' });
    await expect(bloco).toBeVisible();
    await expect(bloco.getByText(/^Aula 1 · 08:00/)).toBeVisible();
    // O seed não apaga o diário: um texto novo a cada vez para o autosave sempre gravar.
    const texto = `Hardware: placa-mãe e barramentos (${Date.now()})`;
    const saved = page.waitForResponse(response => (
        response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/admin/attendance/diary'
    ));
    await bloco.getByLabel('Conteúdo ministrado').first().fill(texto);
    await bloco.getByLabel('Atividade (opcional)').first().fill('Montagem em dupla');
    const response = await saved;
    expect(response.status()).toBe(200);
    await expect(bloco.getByText(/Salvo às/)).toBeVisible();

    // Outra data e de volta: o texto continua.
    await page.getByLabel('Data').fill('2026-07-14');
    await expect(bloco.getByLabel('Conteúdo ministrado').first()).toHaveValue('');
    await page.getByLabel('Data').fill('2026-07-13');
    await expect(bloco.getByLabel('Conteúdo ministrado').first()).toHaveValue(texto);
    await expect(bloco.getByLabel('Atividade (opcional)').first()).toHaveValue('Montagem em dupla');

    await page.getByRole('button', { name: 'Exportar CSV', exact: true }).click();
    const dialogo = page.getByRole('dialog', { name: 'Exportar a presença' });
    await expect(dialogo.getByLabel('De')).toHaveValue('2026-07-01');
    await expect(dialogo.getByLabel('Até')).toHaveValue('2026-07-31');
    const exported = page.waitForResponse(res => new URL(res.url()).pathname === '/api/admin/attendance/export');
    await dialogo.getByRole('button', { name: 'Baixar CSV', exact: true }).click();
    const exportResponse = await exported;
    expect(exportResponse.status()).toBe(200);
    const params = new URL(exportResponse.url()).searchParams;
    expect(params.get('from')).toBe('2026-07-01');
    expect(params.get('to')).toBe('2026-07-31');
    expect(params.get('courseId')).toBeTruthy();
    await expect(dialogo).toBeHidden();
});

// Diário de classe do mês (B12 / P4-S8, FUN-09): com a chamada concluída e o conteúdo da
// aula escrito, "Diário do mês" abre o documento para imprimir, cada disciplina nas suas
// folhas e cada folha numa página.
test('[UC-DIARIO-002] Diário do mês abre o documento com a presença e o conteúdo das aulas', async ({ page }) => {
    test.setTimeout(60000);
    await loginAdminAndEnterWorkspace(page);
    await page.getByRole('link', { name: 'Chamada', exact: true }).click();
    await page.getByLabel('Data').fill('2026-07-13');
    const bloco = page.getByRole('region', { name: 'Conteúdo das aulas' });
    await expect(bloco).toBeVisible();
    const texto = `Sistemas de numeração (${Date.now()})`;
    const saved = page.waitForResponse(response => (
        response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/admin/attendance/diary'
    ));
    await bloco.getByLabel('Conteúdo ministrado').first().fill(texto);
    expect((await saved).status()).toBe(200);

    const chamada = page.waitForResponse(response => (
        response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/admin/attendance/bulk'
    ));
    await page.getByRole('button', { name: 'Concluir chamada', exact: true }).click();
    await page.getByRole('dialog', { name: 'Concluir chamada?' }).getByRole('button', { name: 'Concluir chamada', exact: true }).click();
    expect((await chamada).status()).toBe(200);

    await page.getByRole('button', { name: 'Diário do mês', exact: true }).click();
    const dialogo = page.getByRole('dialog', { name: 'Diário de classe do mês' });
    await expect(dialogo.getByLabel('Mês')).toHaveValue('2026-07');
    const month = page.waitForResponse(res => new URL(res.url()).pathname === '/api/admin/attendance/diary/month');
    const popupPromise = page.waitForEvent('popup');
    await dialogo.getByRole('button', { name: 'Abrir para imprimir', exact: true }).click();
    const response = await month;
    expect(response.status()).toBe(200);
    expect(new URL(response.url()).searchParams.get('month')).toBe('2026-07');
    const popup = await popupPromise;
    await expect(popup.locator('article.folha').first()).toBeVisible();
    await expect(popup.locator('.subtitulo').first()).toHaveText('Fundamentos de TI · julho de 2026');
    await expect(popup.getByText(texto)).toBeVisible();
    await expect(popup.locator('table.grade').first()).toContainText('Alice Aluna');
    await expect(popup.locator('.rodape').first()).toContainText('Gerado por');
    // A J que conta como falta e a abonada (A) se distinguem na legenda.
    await expect(popup.locator('.obs').first()).toContainText('A = falta justificada e abonada');
    // Cada folha cabe numa página A4 deitada (o cabeçalho da escola em cada página).
    const folhas = await popup.locator('article.folha').count();
    const pdf = (await popup.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
    expect((pdf.match(/\/Type\s*\/Page(?!s)/g) || []).length).toBe(folhas);
    await expect(dialogo).toBeHidden();
    await popup.close();
});

// Dia não letivo pela tela (B7 / P2-S6, FUN-15): o professor cadastra um feriado para
// hoje no Calendário; o Dashboard deixa de cobrar a chamada e diz que hoje não tem aula, e
// a Chamada mostra a faixa no lugar da grade. A seed tem grade de segunda a sexta: no fim
// de semana a cobrança da chamada não existe antes, então só o "antes" muda de assert.
test('[UC-PRESENCA-005] feriado cadastrado hoje some do "Precisa de você" e a Chamada mostra a faixa', async ({ page, request }) => {
    test.setTimeout(90000);
    const { today } = await (await request.get('/api/settings/public')).json();
    const weekday = new Date(`${today}T12:00:00`).getDay();
    const diaDeAula = weekday >= 1 && weekday <= 5;

    await loginAdminAndEnterWorkspace(page);
    const pendente = page.getByText('Chamada de hoje não lançada');
    if (diaDeAula) await expect(pendente).toBeVisible({ timeout: 15000 });

    await page.getByRole('link', { name: 'Calendário', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Calendário', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Dia não letivo', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Novo dia não letivo' });
    await dialog.getByLabel('Nome').fill('Feriado municipal de teste');
    await dialog.getByLabel('Data (ou início)').fill(today);
    await expect(dialog.getByLabel('Para quem vale')).toHaveValue('turma');
    const saved = page.waitForResponse(response => response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/admin/calendar/non-school-days/create');
    await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();
    const lista = page.getByRole('list', { name: 'Feriados e recessos deste mês' });
    await expect(lista.getByText('Feriado municipal de teste')).toBeVisible();
    await expect(page.locator(`[data-date="${today}"]`)).toHaveAttribute('data-sem-aula', 'true');

    await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Agora' }).getByText(/Hoje não tem aula: Feriado municipal de teste/)).toBeVisible({ timeout: 15000 });
    await expect(pendente).toHaveCount(0);

    await page.getByRole('link', { name: 'Chamada', exact: true }).click();
    await expect(page.getByLabel('Data')).toHaveValue(today);
    await expect(page.getByText('Não há aula neste dia: Feriado municipal de teste')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Concluir chamada', exact: true })).toHaveCount(0);
    if (diaDeAula) await expect(page.getByRole('button', { name: 'Fazer a chamada mesmo assim' })).toBeVisible();

    // No celular (375 px) o Calendário vira lista por dia e a página não rola para o lado.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/calendario');
    await expect(page.getByRole('list', { name: /^Dias de / })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('list', { name: /^Dias de / }).getByText('Sem aula').first()).toBeVisible();
    const scroll = await page.evaluate(() => document.scrollingElement.scrollWidth);
    expect(scroll).toBeLessThanOrEqual(375);
});

// Chamada pelo teclado (fase 4, C8 = G2-S8; ACS-15, ACS-08): os atalhos só valem com o foco
// numa linha da lista; o Concluir é o Modal comum (cobre a tela inteira, foco dentro, Esc
// fecha) e o aviso de desfazer fica preso à janela, não ao conteúdo da página.
test('[UC-CHAMADATECLA-109] atalhos só na lista, anúncio da mudança, Modal de Concluir e aviso de desfazer na janela', async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginAdminAndEnterWorkspace(page);
    await page.getByRole('link', { name: 'Chamada', exact: true }).click();
    await page.getByLabel('Data').fill('2026-07-15');
    const alice = page.getByRole('group', { name: /^Alice Aluna, / });
    await expect(alice).toBeVisible();
    const faltaAlice = page.getByRole('radiogroup', { name: 'Status de Alice Aluna' }).getByRole('radio', { name: 'Falta' });
    const marcadas = page.locator('[role="radio"][aria-checked="true"]');
    const antes = await marcadas.evaluateAll(els => els.map(el => el.getAttribute('title')).join(','));

    // Foco no botão de tema: ↓ e F não mudam ninguém (antes lançavam falta no aluno "selecionado").
    await page.getByRole('button', { name: /^Mudar para tema/ }).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('f');
    expect(await marcadas.evaluateAll(els => els.map(el => el.getAttribute('title')).join(','))).toBe(antes);

    // Foco na linha: F marca falta, o nome da linha muda e o leitor de tela ouve a mudança.
    await alice.focus();
    await page.keyboard.press('f');
    await expect(faltaAlice).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('group', { name: 'Alice Aluna, falta' })).toBeFocused();
    await expect(page.locator('[data-anunciador="polite"]')).toHaveText('Alice Aluna: falta.');
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement.getAttribute('data-chamada-linha'))).not.toBe(null);
    await expect(alice).not.toBeFocused();
    await alice.focus();
    await page.keyboard.press('p');
    await expect(faltaAlice).toHaveAttribute('aria-checked', 'false');

    // Concluir: o fundo cobre a janela inteira (antes começava depois do menu) e o foco fica dentro.
    await page.getByRole('button', { name: 'Concluir chamada', exact: true }).click();
    const conclusao = page.getByRole('dialog', { name: 'Concluir chamada?' });
    await expect(conclusao).toBeVisible();
    const fundo = await conclusao.evaluate(el => { const r = el.parentElement.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, janela: window.innerWidth }; });
    expect(fundo.left).toBe(0);
    expect(fundo.top).toBe(0);
    expect(fundo.width).toBe(fundo.janela);
    await expect.poll(() => conclusao.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    expect(await conclusao.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(conclusao).toBeHidden();

    // "Todos presente": o aviso de desfazer aparece na janela (antes ficava preso ao fim do conteúdo).
    await page.getByRole('button', { name: 'Todos presente', exact: true }).click();
    const desfazer = page.getByRole('button', { name: 'Desfazer', exact: true });
    await expect(desfazer).toBeInViewport();
    await desfazer.click();
    await expect(desfazer).toBeHidden();
    await expect(page.getByRole('button', { name: 'Todos presente', exact: true })).toBeFocused();
});

// O atalho que desabilita o botão em foco (F ou J com o foco em "Saiu cedo") não pode largar
// o foco no <body>: antes o Chrome o mandava para lá logo depois, e ↓ e as letras paravam até
// o próximo Tab. O jsdom não tira o foco de botão desabilitado; por isso o caso é no navegador.
test('[UC-CHAMADATECLA-112] F com o foco em "Saiu cedo" devolve o foco à linha e as teclas continuam', async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginAdminAndEnterWorkspace(page);
    await page.getByRole('link', { name: 'Chamada', exact: true }).click();
    await page.getByLabel('Data').fill('2026-07-15');
    const primeira = page.locator('[data-chamada-linha="0"]');
    const segunda = page.locator('[data-chamada-linha="1"]');
    await expect(primeira).toBeVisible();
    const saiuCedo = primeira.getByRole('button', { name: 'Saiu cedo' });
    await saiuCedo.focus();
    await page.keyboard.press('f');
    await expect(saiuCedo).toBeDisabled();
    await expect(primeira).toBeFocused();
    // Mais de um quadro depois, o foco continua na linha (antes caía no <body>).
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    await expect(primeira).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(segunda).toBeFocused();
    const faltaSegunda = segunda.getByRole('radio', { name: 'Falta' });
    await page.keyboard.press('f');
    await expect(faltaSegunda).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('p');
    await expect(faltaSegunda).toHaveAttribute('aria-checked', 'false');
});

// O aviso de "Todos presente" não cobre o aluno em foco (fase 4, C8, ajuste 2): a 375 px,
// descer com ↓ pela lista depois de "Todos presente" deixava a linha em foco atrás do aviso
// (só o contorno de cima à mostra). O Desfazer vem logo depois do botão no Tab (antes, depois
// da página toda), e o anexo da justificativa recebe o foco pelo Tab e envia como professor
// (antes o campo ficava com display:none e o servidor recusava sem o curso e a turma).
test('[UC-CHAMADATECLA-115] a 375 px o aviso de desfazer não cobre o aluno em foco; Desfazer logo depois do botão; anexo pelo teclado', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/login');
    await page.getByRole('button', { name: 'Professor', exact: true }).click();
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:3132\/$/, { timeout: 15000 });
    const gate = page.getByRole('heading', { name: 'Selecione o curso e a turma' });
    await expect(gate.or(page.getByRole('link', { name: 'Chamada', exact: true }))).toBeVisible({ timeout: 15000 });
    if (await gate.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma/ }).first().click();
    }
    await expect(page.getByRole('link', { name: 'Chamada', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/chamada');
    await page.getByLabel('Data').fill('2026-07-15');
    await expect(page.locator('[data-chamada-linha="0"]')).toBeVisible();

    const todos = page.getByRole('button', { name: 'Todos presente', exact: true });
    await todos.click();
    const desfazer = page.getByRole('button', { name: 'Desfazer', exact: true });
    await expect(desfazer).toBeInViewport();
    await todos.focus();
    await page.keyboard.press('Tab');
    await expect(desfazer).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('switch', { name: 'Atalhos de teclado' })).toBeFocused();

    // Espera a rolagem (suave em algumas interfaces) parar antes de medir.
    const assentar = () => page.evaluate(() => new Promise((ok) => {
        let ultimo = null; let iguais = 0;
        const passo = () => {
            const agora = document.activeElement.getBoundingClientRect().top;
            if (agora === ultimo) iguais += 1; else { iguais = 0; ultimo = agora; }
            if (iguais >= 5) ok(); else requestAnimationFrame(passo);
        };
        requestAnimationFrame(passo);
    }));
    // O nome e o status do aluno em foco ficam à mostra, fora do aviso.
    const aMostra = () => page.evaluate(() => {
        const linha = document.activeElement;
        const meio = (el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.left + Math.min(10, r.width / 2), r.top + r.height / 2); };
        const nome = meio(linha.querySelector('p'));
        const status = meio(linha.querySelector('[role="radiogroup"]'));
        return { linha: linha.getAttribute('data-chamada-linha'), nome: !!nome && linha.contains(nome), status: !!status && linha.contains(status) };
    });
    await page.locator('[data-chamada-linha="0"]').focus();
    const total = await page.locator('[data-chamada-linha]').count();
    expect(total).toBeGreaterThan(5);
    for (let i = 1; i < total; i += 1) {
        await page.keyboard.press('ArrowDown');
        await expect(page.locator(`[data-chamada-linha="${i}"]`)).toBeFocused();
        await assentar();
        expect(await aMostra()).toEqual({ linha: String(i), nome: true, status: true });
    }
    await expect(desfazer).toBeInViewport();

    // Anexo da justificativa: J no aluno, Tab do último tipo vai para "Anexar atestado/documento".
    const ultima = page.locator(`[data-chamada-linha="${total - 1}"]`);
    await page.keyboard.press('j');
    await ultima.getByRole('group', { name: 'Tipo de justificativa' }).getByRole('button', { name: 'Outro', exact: true }).focus();
    await page.keyboard.press('Tab');
    const anexo = ultima.getByLabel('Anexar atestado/documento');
    await expect(anexo).toBeFocused();
    const resposta = page.waitForResponse((res) => res.url().includes('/api/admin/attendance/justification-upload'));
    await anexo.setInputFiles({ name: 'atestado.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
    expect((await resposta).status()).toBe(200);
    await expect(ultima.getByRole('button', { name: 'Remover anexo' })).toBeVisible();
});
