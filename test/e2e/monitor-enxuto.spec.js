// Monitor enxuto e controles por estado (fase 4, C2; G4-S9, D10, D11 e contrato C12 do G4:
// UXI-19, UXI-06). No navegador de verdade, com a aplicação preparada do seed
// (Avaliacao_FUTEC_5):
// - a barra do Monitor mostra só o que cabe na prova preparada (Iniciar, +5 min, Aviso à
//   turma e Mais ações; sem Pausar nem Finalizar);
// - a linha do aluno tem ícone, Foco (só travado) e o menu; IP e Versão só a partir de xl;
//   abaixo de lg cada aluno é um cartão, sem rolar de lado, e o menu do aluno funciona pelo
//   teclado (Enter abre no primeiro item, Esc fecha e devolve o foco);
// - com a turma cheia e textos longos (ajuste 1 do C2), a linha fica numa altura só, os
//   botões do cartão têm 44 px e nada rola de lado;
// - /provas?prova=<chave> abre a prova, o cartão "Aplicação online" mostra os controles da
//   preparada e /provas não rola de lado a 320 nem a 375 px (sobra da J0: rolava 56 px).
const { test, expect } = require('@playwright/test');

test.describe.configure({ mode: 'serial' });

const EXAM = 'Avaliacao_FUTEC_5';

test.beforeAll(async ({ request }) => {
    await request.post('/api/test/seed');
});

async function entrar(page) {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Administrador', exact: true }).first().click();
    const escolha = page.getByRole('heading', { name: 'Selecione o curso e a turma' });
    const dashboard = page.getByRole('heading', { name: 'Dashboard' });
    await expect(escolha.or(dashboard)).toBeVisible({ timeout: 15000 });
    if (await escolha.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: /Entrar em .+, turma 1DES/ }).first().click();
    }
    await expect(dashboard).toBeVisible({ timeout: 15000 });
}

// Quanto a página e o <main> rolam de lado (0: nada).
async function sobraLateral(page) {
    return page.evaluate(() => {
        const main = document.querySelector('main');
        return {
            pagina: document.documentElement.scrollWidth - window.innerWidth,
            main: main ? main.scrollWidth - main.clientWidth : 0,
        };
    });
}

async function abrirMonitor(page, largura, aluno = /Alice Aluna/) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.goto('/monitor');
    const barra = page.getByTestId('monitor-action-bar');
    await expect(barra).toHaveAttribute('data-estado', 'preparada', { timeout: 15000 });
    await expect(page.getByText(aluno).first()).toBeVisible({ timeout: 15000 });
    return barra;
}

test('[UC-MONITOR-002] [UC-MONITOR-003] Monitor: barra da preparada, linha enxuta por largura e cartões pelo teclado', async ({ page }) => {
    test.setTimeout(90000);
    await entrar(page);

    const barra = await abrirMonitor(page, 1280);
    await expect(barra.getByRole('button', { name: 'Iniciar prova e avisar alunos' })).toBeVisible();
    await expect(barra.getByRole('button', { name: 'Pausar' })).toHaveCount(0);
    await expect(barra.getByRole('button', { name: 'Finalizar' })).toHaveCount(0);
    const tabela = page.getByRole('table', { name: 'Alunos desta aplicação' });
    await expect(tabela.getByRole('columnheader')).toHaveText(['Aluno', 'IP', 'Status', 'Versão', 'Tempo', 'Progresso', 'Atalhos', 'Foco', 'Ações']);
    const linha = tabela.getByRole('row').filter({ hasText: 'Alice Aluna' });
    await expect(linha.getByRole('button', { name: 'Ver respostas de Alice Aluna' })).toBeVisible();
    await expect(linha.getByRole('button', { name: 'Mais ações de Alice Aluna' })).toBeVisible();
    for (const antigo of ['Tempo', 'Msg']) await expect(linha.getByRole('button', { name: antigo, exact: true })).toHaveCount(0);
    expect(await sobraLateral(page)).toEqual({ pagina: 0, main: 0 });

    await abrirMonitor(page, 1024);
    await expect(tabela.getByRole('columnheader')).toHaveText(['Aluno', 'Status', 'Tempo', 'Progresso', 'Atalhos', 'Foco', 'Ações']);
    // A tabela cabe no quadro: nada de Foco e Ações escondidos na rolagem lateral.
    expect(await tabela.evaluate((no) => no.parentElement.scrollWidth - no.parentElement.clientWidth)).toBeLessThanOrEqual(0);

    for (const largura of [900, 375]) {
        await abrirMonitor(page, largura);
        await expect(page.getByRole('table')).toHaveCount(0);
        const cartao = page.getByRole('article', { name: 'Alice Aluna' });
        await expect(cartao).toBeVisible();
        expect(await sobraLateral(page), `Monitor a ${largura} px`).toEqual({ pagina: 0, main: 0 });
    }
    const menu = page.getByRole('button', { name: 'Mais ações de Alice Aluna' });
    const caixa = await menu.boundingBox();
    expect(Math.round(caixa.width)).toBeGreaterThanOrEqual(44);
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Ajustar tempo' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Enviar mensagem' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(menu).toBeFocused();
});

// Turma cheia com texto longo (ajuste 1 do C2): na demonstração (4 alunos, textos curtos) a
// linha ficava enxuta, mas com a turma real (13 alunos, registros de foco longos, nome longo
// da prova) a coluna Ações encolhia até um botão, o ícone e o menu ficavam um embaixo do
// outro (93 px por aluno, 1.209 px para 13 alunos a 1440 px), os botões do cartão ficavam com
// 32 px, o nome longo da prova empurrava o Monitor de lado a 1024 e a 375 px e, com um aluno
// travado, o "Foco" na coluna Ações fazia a tabela passar do quadro a 1366 px e abaixo. A
// lista de aplicações e o monitor-status são trocados por uma turma assim, montada aqui.
const PROVA_LONGA = 'Avaliacao_Diagnostico_de_redes_locais_com_dissertativa_mx4bjoy5';
const NOMES = ['Maria Eduarda Albuquerque Cavalcanti', 'João Pedro Nascimento Ferreira', 'Ana Beatriz Gonçalves', 'Elisa Ferreira',
    'Francisco de Assis Pereira Júnior', 'Gabriela Lima', 'Henrique Costa', 'Isabela Rocha', 'João Martins', 'Karen Alves',
    'Lucas Ribeiro', 'Otávio Araújo', 'Patrícia Nogueira da Silva Sauro'];
const BLOQUEADA = 'Elisa Ferreira';

function turmaCheia() {
    return NOMES.map((nome, i) => ({
        email: `${nome.split(' ')[0].normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase()}.aluno${i}@escola-tecnica-modelo.edu.br`,
        name: nome,
        status: nome === BLOQUEADA ? 'focus_locked' : (i % 4 === 1 ? 'blur' : 'online'),
        ip: `10.20.30.${40 + i}`,
        progress: `${i % 11}/10`,
        keystrokeCount: 7 * i,
        suspiciousCount: i % 5 === 2 ? 2 : 0,
        assignedVersion: i % 2 ? 'B' : 'A',
        attemptNumber: 1,
        maxAttempts: 2,
        deliveredAttempts: 0,
        attemptInProgress: true,
        timerRemaining: 1800 + i,
        focusLocked: nome === BLOQUEADA,
        focusLockReason: nome === BLOQUEADA ? 'fullscreen_exit' : undefined,
        ipChangeCount: i === 6 ? 2 : 0,
        logs: i % 2 ? [{ eventType: 'fullscreen_exit' }, { eventType: 'focus_unlocked' }] : [{ eventType: 'exam_left', details: 'Saiu da prova pela barra do navegador' }, { eventType: 'exam_return' }],
    }));
}

async function trocarPelaTurmaCheia(page) {
    await page.route(/\/api\/admin\/exam-applications\?(?:.*&)?view=summary(?:&|$)/, async (route) => {
        const resposta = await route.fetch();
        const corpo = await resposta.json();
        const lista = (Array.isArray(corpo.applications) ? corpo.applications : []).map((item) => ({ ...item, examKey: `${item.examKey}_${PROVA_LONGA}` }));
        await route.fulfill({ response: resposta, json: { ...corpo, applications: lista } });
    });
    await page.route(/\/api\/admin\/monitor-status\//, (route) => route.fulfill({ json: turmaCheia() }));
    await page.route(/\/api\/admin\/question-reports\//, (route) => route.fulfill({ json: { groups: [], totalOpen: 0 } }));
}

test('[UC-MONITOR-004] Monitor com a turma cheia e textos longos: linha numa altura só, cartões de 44 px e nada rola de lado', async ({ page }) => {
    test.setTimeout(120000);
    await entrar(page);
    await trocarPelaTurmaCheia(page);

    for (const largura of [1440, 1366, 1280, 1024]) {
        await abrirMonitor(page, largura, BLOQUEADA);
        await expect(page.locator('main tbody tr')).toHaveCount(NOMES.length);
        await expect(page.getByRole('button', { name: `Liberar foco de ${BLOQUEADA}` })).toBeVisible();
        const medida = await page.evaluate(() => [...document.querySelectorAll('main tbody tr')].map((linha) => {
            const botoes = [...linha.lastElementChild.querySelectorAll('button')].map((botao) => Math.round(botao.getBoundingClientRect().top));
            return { aluno: linha.firstElementChild.innerText.split('\n')[0], linhas: new Set(botoes).size, altura: Math.round(linha.getBoundingClientRect().height) };
        }));
        for (const linha of medida) expect(linha.linhas, `${linha.aluno} a ${largura} px: botões da coluna Ações numa linha só`).toBe(1);
        const total = medida.reduce((soma, linha) => soma + linha.altura, 0);
        // Com esta turma, antes do ajuste: 1.281 px a 1440, 1.461 a 1366, 1.729 a 1280 e 2.041 a
        // 1024 (botões da aluna travada em três linhas, e-mail em até três linhas, a tabela
        // passando do quadro a 1280 e a página rolando 201 px de lado a 1024); depois, cerca de
        // 1.040, 1.065, 1.200 e 1.340 px. A folga cobre outra fonte (a do contêiner do GitHub).
        const limite = largura >= 1366 ? 1200 : largura >= 1280 ? 1400 : 1600;
        expect(total, `altura dos ${NOMES.length} alunos a ${largura} px`).toBeLessThanOrEqual(limite);
        expect(await sobraLateral(page), `Monitor com a turma cheia a ${largura} px`).toEqual({ pagina: 0, main: 0 });
        const tabela = page.getByRole('table', { name: 'Alunos desta aplicação' });
        expect(await tabela.evaluate((no) => no.parentElement.scrollWidth - no.parentElement.clientWidth), `tabela a ${largura} px`).toBeLessThanOrEqual(0);
    }

    for (const largura of [900, 375]) {
        await abrirMonitor(page, largura, BLOQUEADA);
        await expect(page.getByTestId('monitor-student-card')).toHaveCount(NOMES.length);
        expect(await sobraLateral(page), `Monitor com a turma cheia a ${largura} px`).toEqual({ pagina: 0, main: 0 });
        const cartao = page.getByRole('article', { name: BLOQUEADA });
        const caixas = await cartao.getByRole('button').evaluateAll((botoes) => botoes.map((botao) => {
            const caixa = botao.getBoundingClientRect();
            return { nome: botao.getAttribute('aria-label') || botao.textContent.trim(), largura: Math.round(caixa.width), altura: Math.round(caixa.height) };
        }));
        expect(caixas.map((caixa) => caixa.nome)).toEqual(expect.arrayContaining([`Ver respostas de ${BLOQUEADA}`, `Liberar foco de ${BLOQUEADA}`, `Mais ações de ${BLOQUEADA}`]));
        for (const caixa of caixas) {
            expect(caixa.altura, `${caixa.nome} a ${largura} px: altura`).toBeGreaterThanOrEqual(44);
            expect(caixa.largura, `${caixa.nome} a ${largura} px: largura`).toBeGreaterThanOrEqual(44);
        }
    }
});

test('[UC-APLICACAO-003] [UC-APLICACAO-004] Provas: o link ?prova= abre a prova com os controles da preparada e a tela não rola de lado', async ({ page }) => {
    test.setTimeout(90000);
    await entrar(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/provas?prova=${EXAM}`);
    const voltar = page.getByRole('button', { name: 'Voltar para provas' });
    await expect(voltar).toBeVisible({ timeout: 15000 });
    const controles = page.getByRole('group', { name: 'Controles da aplicação' });
    await expect(controles).toHaveAttribute('data-estado', 'preparada');
    await expect(controles.getByRole('button')).toHaveText(['Abrir Monitor', 'Cancelar aplicação']);
    for (const antigo of ['Pausar', 'Retomar', 'Finalizar', 'Bloquear']) await expect(page.getByRole('button', { name: antigo, exact: true })).toHaveCount(0);
    await voltar.click();
    await expect(page).not.toHaveURL(/prova=/);
    await page.locator('.pvb-exam', { hasText: EXAM }).first().click();
    await expect(page).toHaveURL(new RegExp(`\\?prova=${EXAM}$`));

    for (const largura of [320, 375]) {
        await page.setViewportSize({ width: largura, height: 800 });
        await page.goto('/provas');
        await expect(page.getByRole('heading', { name: 'Provas', level: 1 })).toBeVisible({ timeout: 15000 });
        await expect(page.locator('.pvb-exam').first()).toBeVisible({ timeout: 15000 });
        expect(await sobraLateral(page), `/provas a ${largura} px`).toEqual({ pagina: 0, main: 0 });
        await page.goto(`/provas?prova=${EXAM}`);
        await expect(voltar).toBeVisible({ timeout: 15000 });
        expect(await sobraLateral(page), `/provas?prova a ${largura} px`).toEqual({ pagina: 0, main: 0 });
    }
});
