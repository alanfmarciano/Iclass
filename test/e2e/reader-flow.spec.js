// Leitor do aluno no celular (fase 4, AG2; G3-S1 do desenho: UXA-15 e a regressão da
// UXA-10). O professor grava uma apostila com o que o material de fora costuma ter (tabela
// de quatro colunas, endereço comprido sem espaço, bloco de código largo e listas) pela
// mesma rota do Editor, e o aluno num celular de 375 px abre a unidade:
// - a tabela rola dentro da caixa dela (div.tabela-rolagem, role=region, com nome e no Tab)
//   e nem a página nem o <main> rolam para o lado; a seta do teclado rola a tabela;
// - as listas têm marcador (disc, circle dentro de outra lista, decimal);
// - axe sem violação no leitor, no tema claro e no escuro;
// - anotar um parágrafo, recarregar e ver o destaque; postar uma dúvida no fórum da
//   unidade e vê-la ali e em "Dúvidas" (antes as duas chamadas iam sem a sessão: 401/400);
// - o caderno da unidade e o Caderno salvam sozinhos (AG4, UXA-18): digitar, sair logo e
//   voltar, e o texto continua lá; com a rede caída, o diálogo "Você tem anotações não
//   salvas" pergunta antes de sair.
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes, descreverResultado } = require('./support/acessibilidade');

const COURSE = 'curso_legacy_01';
const UNIT = 'Apostila_FECOP_5';
// Dívida de contraste do leitor medida em 30/11/2026 (ver o teste abaixo). No tema escuro,
// 1 desde 01/12/2026: o helper do axe passou a medir cada texto do cartão em gradiente
// contra a pior ponta para ELE (pendência do AG23a) e achou o link vermelho (#ef4444) a
// 4,46:1 na ponta mais clara do cartão (rgb(27, 29, 37)); antes ele era medido contra a
// ponta escura, escolhida pelo texto escuro dos botões, e passava (falso verde). A cor do
// link é dos tokens de contraste (F2a, contrato C-TOKENS: text-primary vira --primary-text).
const DIVIDA_CONTRASTE_LEITOR = { claro: 2, escuro: 1 };
// A faixa "Prova disponível" (StudentExamAvailability, fixa no rodapé do portal) não é do
// leitor e só aparece quando outro spec da suíte deixou uma prova aberta para a 1DES: o
// exam-flow.spec.js deixa a "Prova E2E fluxo editada" em andamento, e a semente não fecha
// aplicação que ela não criou. Na e2e inteira (F0 da fase 4) ela entrava na conta do leitor:
// no tema claro, o rótulo "Prova disponível" (text-primary em 10px) dava 1 nó de contraste
// a mais, e a contagem dependia da ordem dos specs. As duas auditorias do leitor inteiro
// abaixo continuam auditando a faixa em todas as regras; só o contraste dela é contado à
// parte, com a dívida própria abaixo: no tema claro, o rótulo (dívida dos tokens, F2a,
// C-TOKENS: text-primary vira --primary-text); no escuro, nada. Quando a faixa não está na
// tela (o spec sozinho), a conta dela é 0; medir a faixa com uma prova aberta de propósito
// fica para a varredura das telas (AG23). Ajuste 1 da F0: antes a faixa ficava fora de
// todas as regras do axe.
const FAIXA_DA_PROVA = '[aria-label="Aviso de prova disponível"]';
const DIVIDA_CONTRASTE_FAIXA_PROVA = { claro: 1, escuro: 0 };
const MOBILE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };

const APOSTILA = [
    '# Trabalho Remoto + VPN + Segurança',
    '',
    '## Objetivos da aula',
    '',
    '- Configurar o cliente de VPN da escola.',
    '- Conferir a conexão:',
    '  - pelo ícone da bandeja;',
    '  - pelo comando de rede.',
    '',
    '## Comandos de diagnóstico',
    '',
    '| Comando | Para que serve | Exemplo de uso no laboratório | Saída esperada no terminal |',
    '| --- | --- | --- | --- |',
    '| ipconfig | Mostra o endereço da placa de rede | ipconfig /all > relatorio-da-placa.txt | Adaptador Ethernet conectado com DHCP habilitado |',
    '| tracert | Mostra o caminho até o servidor da VPN | tracert vpn.escola-exemplo.local | Rota completa com todos os saltos e tempos de resposta |',
    '',
    'Parágrafo para anotar: a VPN cifra o tráfego entre a casa do aluno e a rede da escola.',
    '',
    'Endereço do manual: https://manuais.escola-exemplo.local/redes/vpn/configuracao-do-cliente-no-windows-e-no-linux-passo-a-passo.html',
    '',
    'Caminho no Linux: `/etc/openvpn/client/configuracao-da-escola-com-certificados-e-chaves.conf`',
    '',
    '```bash',
    'sudo openvpn --config /etc/openvpn/client/configuracao-da-escola.conf --auth-user-pass /etc/openvpn/credenciais.txt --verb 4',
    '```',
    '',
    '## Atividade prática',
    '',
    '1. Instale o cliente.',
    '2. Importe o arquivo de configuração.',
    '3. Teste a conexão e registre o resultado.',
    '',
].join('\n');

async function professorToken(request) {
    const res = await request.post('/api/session/admin-login', { data: { email: 'professor@teste.local', password: 'teste' } });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).sessionToken;
}

async function gravarApostila(request) {
    const token = await professorToken(request);
    const res = await request.put(`/api/admin/material/${UNIT}`, {
        headers: { 'x-admin-session': token },
        data: { markdownText: APOSTILA, courseId: COURSE, scope: 'course' },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
}

// Login pelo formulário: o acesso rápido refaz a semente.
async function entrarComoAluno(browser, options = MOBILE) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByLabel('E-mail ou matrícula').fill('aluno@teste.local');
    await page.getByLabel('Senha', { exact: true }).fill('teste');
    await page.getByRole('button', { name: 'Entrar como aluno' }).click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
    return { context, page };
}

async function abrirUnidade(page) {
    await page.goto(`/aluno/modulos?unidade=${UNIT}`);
    await expect(page.locator('article.prose-iclass h1')).toHaveText('Trabalho Remoto + VPN + Segurança', { timeout: 15000 });
}

// Nós de contraste com violação, separados entre a faixa "Prova disponível" e o resto da
// tela (o leitor), pelos alvos que o axe devolveu.
async function contrastePorArea(page, resultado) {
    const regra = resultado.violacoes.find(violacao => violacao.id === 'color-contrast');
    const alvos = regra ? regra.alvos : [];
    const naFaixa = await page.evaluate(({ lista, faixa }) => lista.filter((alvo) => {
        try {
            const elemento = document.querySelector(alvo);
            return !!(elemento && elemento.closest(faixa));
        } catch {
            return false;
        }
    }).length, { lista: alvos, faixa: FAIXA_DA_PROVA });
    return { leitor: alvos.length - naFaixa, faixa: naFaixa };
}

async function conferirContraste(page, resultado) {
    const { leitor, faixa } = await contrastePorArea(page, resultado);
    expect(leitor, `Contraste do leitor acima da dívida em ${descreverResultado(resultado)}`)
        .toBeLessThanOrEqual(DIVIDA_CONTRASTE_LEITOR[resultado.tema]);
    expect(faixa, `Contraste da faixa "Prova disponível" acima da dívida em ${descreverResultado(resultado)}`)
        .toBeLessThanOrEqual(DIVIDA_CONTRASTE_FAIXA_PROVA[resultado.tema]);
}

async function larguras(page) {
    return page.evaluate(() => {
        const main = document.querySelector('main');
        const box = document.querySelector('article .tabela-rolagem');
        return {
            doc: { scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth },
            main: main ? { scroll: main.scrollWidth, client: main.clientWidth } : null,
            tabela: box ? { scroll: box.scrollWidth, client: box.clientWidth } : null,
        };
    });
}

test.beforeEach(async ({ request }) => {
    await request.post('/api/test/seed');
});

test('[UC-LEITOR-002] apostila no celular: tabela rola na própria caixa, listas com marcador, sem rolagem lateral e sem violação do axe', async ({ browser, request }) => {
    test.setTimeout(120000);
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser);
    try {
        await abrirUnidade(page);

        // A tabela fica na região rolável, com nome e no Tab.
        const regiao = page.getByRole('region', { name: 'Tabela 1: Comando' });
        await expect(regiao).toBeVisible();
        await expect(regiao).toHaveAttribute('tabindex', '0');
        await expect(regiao.locator('> table')).toHaveCount(1);

        // Nem a página nem o <main> rolam para o lado; a tabela é mais larga que a caixa e
        // rola só lá dentro.
        const medida = await larguras(page);
        expect(medida.doc.scroll, `página: ${JSON.stringify(medida)}`).toBeLessThanOrEqual(medida.doc.client);
        expect(medida.main, 'o leitor tem <main>').not.toBeNull();
        expect(medida.main.scroll, `<main>: ${JSON.stringify(medida)}`).toBeLessThanOrEqual(medida.main.client);
        expect(medida.tabela.scroll, `tabela: ${JSON.stringify(medida)}`).toBeGreaterThan(medida.tabela.client);

        // Pelo teclado: o foco chega na caixa e a seta rola a tabela.
        await regiao.focus();
        await expect(regiao).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => regiao.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);

        // O bloco de código largo também rola por dentro e entra no Tab.
        const pre = page.locator('article pre');
        await expect(pre).toHaveAttribute('tabindex', '0');
        await expect(pre.locator('code.language-bash')).toHaveCount(1);

        // Listas com marcador.
        const marcadores = await page.evaluate(() => {
            const style = el => (el ? getComputedStyle(el).listStyleType : null);
            return {
                ul: style(document.querySelector('article ul')),
                ulDentro: style(document.querySelector('article ul ul')),
                ol: style(document.querySelector('article ol')),
            };
        });
        expect(marcadores).toEqual({ ul: 'disc', ulDentro: 'circle', ol: 'decimal' });

        // Acessibilidade do leitor nos dois temas (helper único do axe, AG23a).
        // O contraste tem dívida anterior a esta subetapa (o link da apostila em --primary e a
        // dica "Clique em um parágrafo" em text-subtle, no tema claro), que é do F2a (tokens de
        // contraste do G2): aqui a contagem só reprova se subir. Todo o resto do WCAG A/AA vale.
        for (const resultado of await auditarTemas(page, 'Leitor 375 px')) {
            expect(resultado.porRegra['scrollable-region-focusable'], descreverResultado(resultado)).toBeUndefined();
            await conferirContraste(page, resultado);
            esperarSemViolacoes(resultado, { ignorar: ['color-contrast'] });
        }

        // No computador também não rola para o lado.
        await page.setViewportSize({ width: 1280, height: 900 });
        const largo = await larguras(page);
        expect(largo.doc.scroll, `página 1280: ${JSON.stringify(largo)}`).toBeLessThanOrEqual(largo.doc.client);
        expect(largo.main.scroll, `<main> 1280: ${JSON.stringify(largo)}`).toBeLessThanOrEqual(largo.main.client);
    } finally {
        await context.close();
    }
});

test('[UC-LEITOR-003] anotação volta depois de recarregar e a dúvida aparece no fórum da unidade e em Dúvidas (regressão da UXA-10)', async ({ browser, request }) => {
    test.setTimeout(120000);
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser);
    const recusas = [];
    page.on('response', (response) => {
        const url = response.url();
        if (response.status() >= 400 && /\/api\/(student\/annotations?|forum)/.test(url)) recusas.push(`${response.status()} ${url}`);
    });
    try {
        await abrirUnidade(page);

        // Anotar o parágrafo (clique no parágrafo, como hoje).
        const paragrafo = page.locator('article p', { hasText: 'Parágrafo para anotar' });
        await paragrafo.click();
        const dialogo = page.getByRole('dialog', { name: 'Anotação do parágrafo' });
        await expect(dialogo).toBeVisible();
        await dialogo.getByRole('textbox').fill('Revisar a parte da cifra antes da prova.');
        await dialogo.getByRole('button', { name: 'Salvar' }).click();
        await expect(dialogo).toBeHidden();
        await expect(paragrafo).toHaveClass(/bg-warning\/10/);

        // Recarregar: o destaque volta (vem do servidor, com a sessão do aluno).
        await page.reload();
        await expect(page.locator('article.prose-iclass h1')).toBeVisible({ timeout: 15000 });
        const depois = page.locator('article p', { hasText: 'Parágrafo para anotar' });
        await expect(depois).toHaveClass(/bg-warning\/10/);
        await depois.click();
        await expect(page.getByRole('dialog', { name: 'Anotação do parágrafo' }).getByRole('textbox')).toHaveValue('Revisar a parte da cifra antes da prova.');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Anotação do parágrafo' })).toBeHidden();

        // Dúvida no fórum da unidade: aparece ali e em "Dúvidas".
        const duvida = 'A VPN da escola funciona no celular também?';
        await page.getByPlaceholder('Escreva sua dúvida...').fill(duvida);
        await page.getByRole('button', { name: 'Postar' }).click();
        await expect(page.getByText(duvida)).toBeVisible();
        expect((await larguras(page)).doc.scroll).toBeLessThanOrEqual(375);

        await page.reload();
        await expect(page.getByText(duvida)).toBeVisible({ timeout: 15000 });

        await page.goto('/aluno/duvidas');
        await expect(page.getByRole('heading', { name: 'Dúvidas', level: 1 })).toBeVisible({ timeout: 15000 });
        await expect(page.getByText(duvida)).toBeVisible();

        expect(recusas, 'anotações e fórum sem 4xx').toEqual([]);
    } finally {
        await context.close();
    }
});

// Fase 4, AG4 (G3-S3; UXA-18, D6 do G3, contrato M-GUARDA): antes, o caderno da unidade e o
// Caderno só gravavam pelo botão "Salvar", e sair da tela perdia o texto sem aviso.
async function campoPronto(page, campo) {
    await expect(campo).toBeVisible({ timeout: 15000 });
    await expect(campo).toBeEnabled({ timeout: 15000 });
}

test('[UC-CADERNO-003] caderno da unidade no celular: digitar, sair logo e voltar; com a rede caída, o diálogo pergunta antes de sair', async ({ browser, request }) => {
    test.setTimeout(120000);
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser);
    try {
        await abrirUnidade(page);
        const nota = page.getByRole('textbox', { name: 'Caderno desta unidade' });
        await campoPronto(page, nota);
        await expect(page.getByText('Salvo sozinho enquanto você escreve.')).toBeVisible();

        // Digitar e sair do leitor na hora, antes da pausa de 1,5 s: grava antes de sair.
        await nota.fill('Revisar o comando tracert antes da prova.');
        await page.getByRole('button', { name: 'Voltar aos módulos' }).click();
        await expect(page).toHaveURL(/\/aluno\/modulos$/);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await abrirUnidade(page);
        await campoPronto(page, nota);
        await expect(nota).toHaveValue('Revisar o comando tracert antes da prova.');

        // Salva sozinho na pausa: "Salvo às" e o texto volta depois de recarregar.
        await nota.fill('Revisar o comando tracert antes da prova.\nE o ipconfig /all.');
        await expect(page.getByText(/^Salvo às \d{2}:\d{2}\.$/)).toBeVisible({ timeout: 10000 });
        await page.reload();
        await campoPronto(page, nota);
        await expect(nota).toHaveValue('Revisar o comando tracert antes da prova.\nE o ipconfig /all.');

        // Rede caída: o erro aparece com "Tentar de novo" e sair pergunta.
        await page.route('**/api/student/notes/save', (route) => route.abort('failed'));
        await nota.fill('Texto escrito com a Wi-Fi caída.');
        await expect(page.getByText(/Não foi possível salvar: sem conexão com o servidor/)).toBeVisible({ timeout: 10000 });
        await page.getByRole('button', { name: 'Voltar aos módulos' }).click();
        const dialogo = page.getByRole('dialog', { name: 'Você tem anotações não salvas' });
        await expect(dialogo).toBeVisible();
        await expect(dialogo.getByRole('button', { name: 'Continuar aqui' })).toBeFocused();
        // O diálogo cabe nos 375 px (os três botões quebram linha) e passa no axe.
        const larguras = await page.evaluate(() => {
            const caixa = document.querySelector('[role="dialog"]');
            return { dialogo: caixa.scrollWidth - caixa.clientWidth, pagina: document.documentElement.scrollWidth - document.documentElement.clientWidth };
        });
        expect(larguras).toEqual({ dialogo: 0, pagina: 0 });
        // O diálogo é fixo na tela: sem aumentar a altura da janela (expandir), senão o axe
        // não mede o contraste do que fica sob a camada escura.
        for (const resultado of await auditarTemas(page, 'Diálogo de anotações não salvas 375 px', { incluir: ['[role="dialog"]'], expandir: false })) {
            esperarSemViolacoes(resultado);
        }
        await dialogo.getByRole('button', { name: 'Continuar aqui' }).click();
        await expect(dialogo).toBeHidden();
        await expect(page).toHaveURL(new RegExp(`unidade=${UNIT}`));
        await expect(nota).toHaveValue('Texto escrito com a Wi-Fi caída.');

        // A rede voltou: "Tentar de novo" grava, e sair passa direto.
        await page.unroute('**/api/student/notes/save');
        await page.getByRole('button', { name: 'Tentar de novo' }).click();
        await expect(page.getByText(/^Salvo às \d{2}:\d{2}\.$/)).toBeVisible({ timeout: 10000 });
        await page.getByRole('button', { name: 'Voltar aos módulos' }).click();
        await expect(page).toHaveURL(/\/aluno\/modulos$/);
        await abrirUnidade(page);
        await campoPronto(page, nota);
        await expect(nota).toHaveValue('Texto escrito com a Wi-Fi caída.');
    } finally {
        await context.close();
    }
});

test('[UC-CADERNO-003] Caderno no computador: digitar, ir para a Início logo depois e voltar; esconder a aba grava na hora', async ({ browser }) => {
    test.setTimeout(90000);
    const { context, page } = await entrarComoAluno(browser, { viewport: { width: 1280, height: 900 } });
    try {
        await page.goto('/aluno/caderno');
        const campo = page.getByRole('textbox', { name: 'Minhas anotações' });
        await campoPronto(page, campo);

        await campo.fill('Trazer o pen drive na sexta.');
        await page.getByRole('link', { name: 'Início' }).first().click();
        await expect(page).toHaveURL(/\/aluno$/);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await page.getByRole('link', { name: 'Caderno' }).first().click();
        await campoPronto(page, campo);
        await expect(campo).toHaveValue('Trazer o pen drive na sexta.');

        // Aba escondida (o celular troca de aplicativo): grava antes da pausa de 1,5 s.
        await campo.fill('Trazer o pen drive na sexta e o caderno.');
        const gravou = page.waitForRequest((pedido) => pedido.url().endsWith('/api/student/notes/save'), { timeout: 1000 });
        await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
        });
        const pedido = await gravou;
        expect(JSON.parse(pedido.postData())).toMatchObject({ moduleKey: 'geral', note: 'Trazer o pen drive na sexta e o caderno.' });
        const resposta = await pedido.response();
        expect(resposta && resposta.ok()).toBeTruthy();

        // Axe no cartão da nota geral (indicador, "Salvar agora" e o campo), nos dois temas. O
        // resto do Caderno tem dívida de contraste anterior (o módulo em text-subtle em "Minhas
        // notas por unidade"), que é do F2a.
        await expect(page.getByText(/^Salvo às \d{2}:\d{2}\.$/)).toBeVisible();
        for (const resultado of await auditarTemas(page, 'Caderno 1280 px', { incluir: ['[data-testid="caderno-geral"]'] })) {
            esperarSemViolacoes(resultado);
        }
    } finally {
        await context.close();
    }
});

// Revisão do AG4: (1) o "Salvo às" do leitor sai no fuso da escola, não no do aparelho; (2)
// "Tirar destaque" continua na mesma unidade e não passa pela guarda de saída; (3) "Sair"
// logo depois de digitar no Caderno grava antes de encerrar a sessão (antes o texto se
// perdia sem aviso) e, com a rede caída, pergunta antes.
test('[UC-CADERNO-003] Sair logo depois de digitar grava antes; "Tirar destaque" não pergunta; "Salvo às" no fuso da escola', async ({ browser, request }) => {
    test.setTimeout(120000);
    await gravarApostila(request);
    const publicas = await (await request.get('/api/settings/public')).json();
    const fusoEscola = publicas.timezone;
    // O aparelho num fuso bem diferente do da escola (12 h ou mais de diferença).
    const fusoAparelho = 'Asia/Tokyo';
    expect(fusoEscola).toBeTruthy();
    const hora = (quando, fuso) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: fuso }).format(quando);
    const { context, page } = await entrarComoAluno(browser, { viewport: { width: 1280, height: 900 }, timezoneId: fusoAparelho });
    try {
        // (1) e (2) no leitor, vindo da Busca (?busca=).
        await page.goto(`/aluno/modulos?unidade=${UNIT}&busca=tracert`);
        await expect(page.locator('article.prose-iclass h1')).toHaveText('Trabalho Remoto + VPN + Segurança', { timeout: 15000 });
        const nota = page.getByRole('textbox', { name: 'Caderno desta unidade' });
        await campoPronto(page, nota);
        const antes = new Date();
        await nota.fill('Nota no fuso da escola.');
        const salvo = page.getByText(/^Salvo às \d{2}:\d{2}\.$/);
        await expect(salvo).toBeVisible({ timeout: 10000 });
        const depois = new Date();
        const mostrado = (await salvo.textContent()).match(/\d{2}:\d{2}/)[0];
        expect([hora(antes, fusoEscola), hora(depois, fusoEscola)]).toContain(mostrado);
        expect([hora(antes, fusoAparelho), hora(depois, fusoAparelho)]).not.toContain(mostrado);

        await page.route('**/api/student/notes/save', (route) => route.abort('failed'));
        await nota.fill('Nota com destaque e a rede caída.');
        await expect(page.getByText(/Não foi possível salvar: sem conexão com o servidor/)).toBeVisible({ timeout: 10000 });
        await page.getByRole('button', { name: 'Tirar destaque' }).click();
        await expect(page).toHaveURL(new RegExp(`/aluno/modulos\\?unidade=${UNIT}$`));
        await expect(page.locator('mark')).toHaveCount(0);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(nota).toHaveValue('Nota com destaque e a rede caída.');
        await page.unroute('**/api/student/notes/save');
        await page.getByRole('button', { name: 'Tentar de novo' }).click();
        await expect(salvo).toBeVisible({ timeout: 10000 });

        // (3) Caderno: digitar e clicar em Sair na hora.
        await page.goto('/aluno/caderno');
        const campo = page.getByRole('textbox', { name: 'Minhas anotações' });
        await campoPronto(page, campo);
        await campo.fill('Digitei e cliquei em Sair na hora.');
        await page.getByRole('button', { name: 'Sair', exact: true }).first().click();
        await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
        await expect(page.getByRole('dialog')).toHaveCount(0);

        await page.getByLabel('E-mail ou matrícula').fill('aluno@teste.local');
        await page.getByLabel('Senha', { exact: true }).fill('teste');
        await page.getByRole('button', { name: 'Entrar como aluno' }).click();
        await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
        await page.goto('/aluno/caderno');
        await campoPronto(page, campo);
        await expect(campo).toHaveValue('Digitei e cliquei em Sair na hora.');

        // Rede caída: Sair pergunta; "Continuar aqui" fica com a sessão e o texto.
        await page.route('**/api/student/notes/save', (route) => route.abort('failed'));
        await campo.fill('Texto com a rede caída antes do Sair.');
        await page.getByRole('button', { name: 'Sair', exact: true }).first().click();
        const dialogo = page.getByRole('dialog', { name: 'Você tem anotações não salvas' });
        await expect(dialogo).toBeVisible({ timeout: 10000 });
        await expect(dialogo.getByRole('button', { name: 'Continuar aqui' })).toBeFocused();
        await dialogo.getByRole('button', { name: 'Continuar aqui' }).click();
        await expect(dialogo).toBeHidden();
        await expect(page).toHaveURL(/\/aluno\/caderno$/);
        await expect(campo).toHaveValue('Texto com a rede caída antes do Sair.');
        // A rede voltou: Sair grava antes e sai.
        await page.unroute('**/api/student/notes/save');
        await page.getByRole('button', { name: 'Sair', exact: true }).first().click();
        await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
        const login = await request.post('/api/student/login', { data: { email: 'aluno@teste.local', password: 'teste' } });
        const token = (await login.json()).sessionToken;
        const lida = await request.post('/api/student/notes/get', { headers: { 'x-session-token': token }, data: { email: 'aluno@teste.local', moduleKey: 'geral' } });
        expect(lida.ok(), await lida.text()).toBeTruthy();
        expect((await lida.json()).note).toBe('Texto com a rede caída antes do Sair.');
    } finally {
        await context.close();
    }
});

// Revisão 2 do AG4: (1) "Sair sem salvar" ainda mandava o texto com keepalive quando a tela
// saía, e com a rede de volta gravava o que o aluno disse não querer; (2) dois cliques em
// "Sair" com a gravação no ar encerravam a sessão duas vezes.
test('[UC-CADERNO-003] "Sair sem salvar" não grava ao sair; dois cliques em Sair encerram a sessão uma vez', async ({ browser, request }) => {
    test.setTimeout(90000);
    const { context, page } = await entrarComoAluno(browser, { viewport: { width: 1280, height: 900 } });
    const gravacoes = [];
    const saidas = [];
    page.on('request', (pedido) => {
        if (pedido.url().endsWith('/api/student/notes/save')) gravacoes.push(JSON.parse(pedido.postData() || '{}').note);
        if (pedido.url().endsWith('/api/student/logout')) saidas.push(pedido.url());
    });
    const notaGeral = async () => {
        const login = await request.post('/api/student/login', { data: { email: 'aluno@teste.local', password: 'teste' } });
        const token = (await login.json()).sessionToken;
        const lida = await request.post('/api/student/notes/get', { headers: { 'x-session-token': token }, data: { email: 'aluno@teste.local', moduleKey: 'geral' } });
        expect(lida.ok(), await lida.text()).toBeTruthy();
        return (await lida.json()).note;
    };
    try {
        await page.goto('/aluno/caderno');
        const campo = page.getByRole('textbox', { name: 'Minhas anotações' });
        await campoPronto(page, campo);
        await campo.fill('Texto que fica guardado.');
        await expect(page.getByText(/^Salvo às \d{2}:\d{2}\.$/)).toBeVisible({ timeout: 10000 });

        // (1) Rede caída, sair pelo menu: o diálogo pergunta. A rede volta com o diálogo aberto
        // e o aluno escolhe "Sair sem salvar": nada mais é gravado.
        await page.route('**/api/student/notes/save', (route) => route.abort('failed'));
        await campo.fill('Rascunho que o aluno não quer guardar.');
        await expect(page.getByText(/Não foi possível salvar: sem conexão com o servidor/)).toBeVisible({ timeout: 10000 });
        await page.getByRole('link', { name: 'Início' }).first().click();
        const dialogo = page.getByRole('dialog', { name: 'Você tem anotações não salvas' });
        await expect(dialogo).toBeVisible({ timeout: 10000 });
        await page.unroute('**/api/student/notes/save');
        const antes = gravacoes.length;
        await dialogo.getByRole('button', { name: 'Sair sem salvar' }).click();
        await expect(page).toHaveURL(/\/aluno$/);
        await page.getByRole('link', { name: 'Caderno' }).first().click();
        await campoPronto(page, campo);
        await expect(campo).toHaveValue('Texto que fica guardado.');
        // O campo reaberto vem do servidor (notes/get). Sem conferir pelo login de fora aqui:
        // entrar de novo como o mesmo aluno encerraria a sessão desta janela.
        expect(gravacoes.slice(antes)).toEqual([]);

        // (2) Gravação lenta e dois cliques em Sair: grava uma vez e encerra a sessão uma vez.
        // O servidor "demora" até o teste liberar o pedido (sem pausa fixa: guarda das pausas
        // da fase 3, test-sem-pausas.test.js), depois de ver o diálogo "Salvando antes de
        // sair…" com a gravação no ar.
        let liberarGravacao;
        const gravacaoLiberada = new Promise((resolve) => { liberarGravacao = resolve; });
        await page.route('**/api/student/notes/save', async (route) => {
            await gravacaoLiberada;
            await route.continue();
        });
        await campo.fill('Dois cliques em Sair.');
        // Os dois cliques no mesmo instante (o segundo antes de o diálogo "Salvando antes de
        // sair…" cobrir a tela).
        await page.getByRole('button', { name: 'Sair', exact: true }).first().evaluate((botao) => { botao.click(); botao.click(); });
        await expect(page.getByText('Salvando antes de sair…')).toBeVisible({ timeout: 10000 });
        expect(saidas).toHaveLength(0);
        liberarGravacao();
        await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
        expect(saidas).toHaveLength(1);
        expect(await notaGeral()).toBe('Dois cliques em Sair.');
    } finally {
        await context.close();
    }
});

// Fase 4, AG5 (G3-S4; UXA-10, D8 do G3): anotar só funcionava com o mouse (o <p> não recebe
// o foco) e as lixeiras do fórum eram botões só com o ícone (axe button-name, que o teste do
// axe acima não via porque o fórum estava vazio).
async function tabAte(page, descricao, achou, maximo = 40) {
    for (let i = 0; i < maximo; i += 1) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(achou)) return;
    }
    throw new Error(`O Tab não chegou em ${descricao} depois de ${maximo} teclas.`);
}

test('[UC-LEITOR-005] anotar trechos só pelo teclado no celular, lixeiras do fórum com nome e axe com o modo ligado e o fórum cheio', async ({ browser, request }) => {
    test.setTimeout(150000);
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser);
    try {
        await abrirUnidade(page);

        // Uma dúvida e uma resposta da própria aluna: as lixeiras aparecem, com nome. (A
        // semente não apaga o fórum: a dúvida de outro teste pode estar ali também.)
        await page.getByPlaceholder('Escreva sua dúvida...').fill('Posso usar a VPN no laboratório?');
        await page.getByRole('button', { name: 'Postar' }).click();
        const cartao = page.locator('div.rounded-md.border', { hasText: 'Posso usar a VPN no laboratório?' });
        await expect(cartao).toBeVisible();
        await cartao.getByPlaceholder('Responder...').fill('Complemento: no laboratório 2.');
        await cartao.getByRole('button', { name: 'Responder' }).click();
        await expect(cartao.getByText('Complemento: no laboratório 2.')).toBeVisible();
        await expect(cartao.getByRole('button', { name: 'Excluir dúvida' })).toHaveCount(1);
        await expect(cartao.getByRole('button', { name: 'Excluir resposta' })).toHaveCount(1);

        // Desligado, nenhum trecho do texto está no Tab.
        const anotar = page.getByRole('button', { name: 'Anotar trechos' });
        await expect(anotar).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('article [data-anotar]')).toHaveCount(0);
        await expect(page.locator('article p[tabindex], article li[tabindex], article blockquote[tabindex]')).toHaveCount(0);

        // Liga pelo teclado.
        await anotar.focus();
        await page.keyboard.press('Enter');
        await expect(anotar).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByText(/Anotar trechos ligado: o Tab passa pelos trechos do texto/)).toBeVisible();

        // Tab até o parágrafo e Enter: o diálogo abre com o trecho. (A semente não apaga as
        // anotações: outro teste pode já ter anotado este parágrafo.)
        const paragrafo = page.locator('article p', { hasText: 'Caminho no Linux' });
        await expect(paragrafo).toHaveAttribute('role', 'button');
        await expect(paragrafo).toHaveAttribute('aria-label', /^(Anotar|Revisar anotação): Caminho no Linux: \/etc\/openvpn\/client\/configuracao-da-escola…$/);
        await tabAte(page, 'o parágrafo do caminho no Linux', () => (document.activeElement.textContent || '').startsWith('Caminho no Linux'));
        await expect(paragrafo).toBeFocused();
        // O foco fica visível no trecho.
        expect(await paragrafo.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
        await page.keyboard.press('Enter');
        const dialogo = page.getByRole('dialog', { name: 'Anotação do parágrafo' });
        await expect(dialogo).toBeVisible();
        await expect(dialogo).toContainText('Caminho no Linux');
        await dialogo.getByRole('textbox').fill('Anotado só com o teclado.');
        await dialogo.getByRole('button', { name: 'Salvar' }).focus();
        await page.keyboard.press('Enter');
        await expect(dialogo).toBeHidden();
        // O foco volta ao trecho, que agora diz que já tem anotação.
        await expect(paragrafo).toBeFocused();
        await expect(paragrafo).toHaveAttribute('aria-label', /^Revisar anotação: Caminho no Linux/);
        await expect(paragrafo).toHaveClass(/bg-warning\/10/);

        // Item de lista: fica com o papel de item (a lista não quebra) e Espaço abre.
        const item = page.locator('article ol > li', { hasText: 'Instale o cliente.' });
        await expect(item).toHaveAttribute('tabindex', '0');
        await expect(item).not.toHaveAttribute('role');
        await expect(item).toHaveAttribute('aria-describedby', 'anotar-trecho-dica');
        await tabAte(page, 'o item "Instale o cliente."', () => (document.activeElement.textContent || '').trim() === 'Instale o cliente.');
        const rolagemAntes = await page.evaluate(() => document.querySelector('main').scrollTop);
        await page.keyboard.press('Space');
        await expect(dialogo).toBeVisible();
        await expect(dialogo).toContainText('Instale o cliente.');
        expect(await page.evaluate(() => document.querySelector('main').scrollTop)).toBe(rolagemAntes);
        await page.keyboard.press('Escape');
        await expect(dialogo).toBeHidden();
        await expect(item).toBeFocused();

        // O parágrafo com link dentro fica com o papel dele (botão com link dentro reprova no
        // axe) e entra no Tab com a dica.
        const comLink = page.locator('article p', { hasText: 'Endereço do manual' });
        await expect(comLink).toHaveAttribute('tabindex', '0');
        await expect(comLink).not.toHaveAttribute('role');

        // Enter no link de dentro do trecho segue o link e não abre a anotação (o clique que o
        // Enter gera subia até o trecho e abria o diálogo junto). O link é de fora da rede da
        // sala: o teste segura a navegação no próprio link, e o clique continua subindo.
        const linkDoManual = comLink.getByRole('link');
        await linkDoManual.evaluate((link) => {
            window.__cliquesNoTrecho = 0;
            link.addEventListener('click', (event) => event.preventDefault());
            link.closest('p').addEventListener('click', () => { window.__cliquesNoTrecho += 1; });
        });
        await comLink.focus();
        await page.keyboard.press('Tab');
        await expect(linkDoManual).toBeFocused();
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() => window.__cliquesNoTrecho)).toBe(1);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(linkDoManual).toBeFocused();

        // 375 px sem rolagem lateral com o modo ligado e o aviso à vista.
        const medida = await larguras(page);
        expect(medida.doc.scroll, `página: ${JSON.stringify(medida)}`).toBeLessThanOrEqual(medida.doc.client);
        expect(medida.main.scroll, `<main>: ${JSON.stringify(medida)}`).toBeLessThanOrEqual(medida.main.client);

        // Axe no leitor inteiro, com o modo ligado e o fórum com as lixeiras, nos dois temas:
        // sem button-name, sem botão com link dentro (nested-interactive) e sem lista quebrada.
        for (const resultado of await auditarTemas(page, 'Leitor com Anotar trechos 375 px')) {
            expect(resultado.porRegra['button-name'], descreverResultado(resultado)).toBeUndefined();
            expect(resultado.porRegra['nested-interactive'], descreverResultado(resultado)).toBeUndefined();
            expect(resultado.porRegra.list, descreverResultado(resultado)).toBeUndefined();
            await conferirContraste(page, resultado);
            esperarSemViolacoes(resultado, { ignorar: ['color-contrast'] });
        }

        // Desligar tira tudo; o clique do mouse continua abrindo.
        await anotar.click();
        await expect(anotar).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('article [data-anotar]')).toHaveCount(0);
        await expect(page.locator('article [role="button"]')).toHaveCount(0);
        await paragrafo.click();
        await expect(dialogo.getByRole('textbox')).toHaveValue('Anotado só com o teclado.');
        await page.keyboard.press('Escape');
        await expect(dialogo).toBeHidden();
        // Desligado, o clique no link também é só do link.
        await linkDoManual.click();
        await expect.poll(() => page.evaluate(() => window.__cliquesNoTrecho)).toBe(2);
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // Lixeira pelo teclado: Enter, confirmar, e a resposta some.
        await cartao.getByRole('button', { name: 'Excluir resposta' }).focus();
        await page.keyboard.press('Enter');
        const confirmar = page.getByRole('dialog', { name: 'Excluir mensagem?' });
        await expect(confirmar).toBeVisible();
        await confirmar.getByRole('button', { name: 'Excluir' }).click();
        await expect(page.getByText('Complemento: no laboratório 2.')).toHaveCount(0);
        await expect(cartao.getByRole('button', { name: 'Excluir resposta' })).toHaveCount(0);
        await expect(cartao.getByRole('button', { name: 'Excluir dúvida' })).toHaveCount(1);
    } finally {
        await context.close();
    }
});
