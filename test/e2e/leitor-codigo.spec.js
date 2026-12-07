// Código da apostila no leitor do aluno (fase 4, AG6; G3-S5 do desenho: CRIT-10). O
// professor grava pela rota do Editor uma apostila com blocos de código de várias
// linguagens (Python, fórmula de planilha, JSON, um bloco sem linguagem e um dentro de
// item de lista), e o aluno num celular de 375 px abre a unidade:
// - o código sai realçado (tk-*), com as cores dos tokens --code-* de conteudo.css, e o
//   contraste de cada cor sobre o fundo do bloco passa de 4,5:1 no tema claro e no escuro;
// - cada bloco tem em cima a faixa "Linguagem · Copiar"; o botão entra no Tab, tem nome
//   ("Copiar código Python"), e copiar põe o código na área de transferência e mostra
//   "Copiado";
// - sem a API de copiar e sem o execCommand (o http://IP da sala num navegador que recusa
//   os dois), abre o ManualCopyModal com o código;
// - nem a página nem o <main> rolam para o lado, e o axe não acha violação no texto da
//   apostila nos dois temas.
const { test, expect } = require('@playwright/test');
const { auditarTemas, esperarSemViolacoes, descreverResultado } = require('./support/acessibilidade');

const COURSE = 'curso_legacy_01';
const UNIT = 'Apostila_FECOP_5';
const MOBILE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
const PYTHON = 'def media(notas):\n    """Média das notas da turma."""\n    return sum(notas) / len(notas)  # sem arredondar\n\nprint(media([7.5, 8, 10]))';

const APOSTILA = [
    '# Código na apostila',
    '',
    'Primeiro parágrafo.',
    '',
    '```python',
    PYTHON,
    '```',
    '',
    'Fórmula da planilha:',
    '',
    '```excel',
    '=SE(A2>=7; "Aprovado"; "Recuperação")',
    '```',
    '',
    '```json',
    '{ "nome": "Ana", "nota": 9.5, "ativo": true }',
    '```',
    '',
    '- Passo com comando:',
    '',
    '  ```bash',
    '  echo "$HOME" # pasta do usuário',
    '  ```',
    '',
    '```',
    'SE temperatura > 300',
    '    EXECUTAR Ligar_Exaustor()',
    '```',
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

// Texto da área de transferência com o fim de linha do Linux: no Windows, o navegador
// devolve o texto copiado com \r\n no lugar de \n (o código copiado é o mesmo).
async function textoCopiado(page) {
    return (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
}

// A área de transferência como a do Windows (\r\n no fim de cada linha), para o teste
// conferir no Linux o que o leitor copia sem depender do fim de linha do sistema.
async function areaDeTransferenciaDoWindows(context) {
    await context.addInitScript(() => {
        const ler = Clipboard.prototype.readText;
        Clipboard.prototype.readText = async function readText() {
            return (await ler.call(this)).replace(/\r?\n/g, '\r\n');
        };
    });
}

async function abrirUnidade(page) {
    await page.goto(`/aluno/modulos?unidade=${UNIT}`);
    await expect(page.locator('article.prose-iclass h1')).toHaveText('Código na apostila', { timeout: 15000 });
}

// Cor de cada tk-* e o contraste sobre o fundo do <pre> (cores calculadas pelo navegador).
async function contrasteDoCodigo(page) {
    return page.evaluate(() => {
        const rgb = value => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
        const lum = ([r, g, b]) => {
            const c = [r, g, b].map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
            return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        };
        const ratio = (a, b) => {
            const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
            return (x + 0.05) / (y + 0.05);
        };
        const out = {};
        for (const kind of ['kw', 'str', 'com', 'num', 'fn']) {
            const span = document.querySelector(`article pre span.tk-${kind}`);
            if (!span) { out[kind] = null; continue; }
            const pre = span.closest('pre');
            const cor = getComputedStyle(span).color;
            const fundo = getComputedStyle(pre).backgroundColor;
            out[kind] = { cor, fundo, razao: Math.round(ratio(rgb(cor), rgb(fundo)) * 100) / 100 };
        }
        return out;
    });
}

test.beforeEach(async ({ request }) => {
    await request.post('/api/test/seed');
});

test('[UC-CONTEUDO-003] código realçado com "Linguagem · Copiar" no celular, contraste das cores nos dois temas e axe sem violação no texto', async ({ browser, request }) => {
    test.setTimeout(120000);
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser);
    try {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await areaDeTransferenciaDoWindows(context);
        await abrirUnidade(page);
        const article = page.locator('article.prose-iclass');

        // Realce por família e a faixa em cima de cada bloco (5 blocos, um dentro da lista).
        await expect(article.locator('pre')).toHaveCount(5);
        await expect(article.locator('.codigo-faixa')).toHaveCount(5);
        await expect(article.locator('code.language-python span.tk-kw').first()).toHaveText('def');
        await expect(article.locator('code.language-excel span.tk-fn')).toHaveText('SE');
        await expect(article.locator('code.language-json span.tk-fn').first()).toHaveText('"nome"');
        await expect(article.locator('code.language-bash span.tk-com')).toHaveText('# pasta do usuário');
        await expect(article.locator('pre').last().locator('span')).toHaveCount(0);
        const rotulos = await article.locator('.codigo-faixa').evaluateAll(bands => bands.map(band => getComputedStyle(band, '::before').content));
        expect(rotulos).toEqual(['"Python"', '"Excel"', '"JSON"', '"Bash"', '"Código"']);

        // O botão: nome, no Tab logo antes do bloco, área de toque de pelo menos 24 px.
        const copiar = page.getByRole('button', { name: 'Copiar código Python' });
        await expect(copiar).toBeVisible();
        const caixa = await copiar.boundingBox();
        expect(caixa.height).toBeGreaterThanOrEqual(24);
        expect(caixa.width).toBeGreaterThanOrEqual(24);
        await copiar.focus();
        await page.keyboard.press('Tab');
        await expect(article.locator('pre').first()).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(copiar).toBeFocused();

        // Copiar pelo teclado: o código vai inteiro para a área de transferência.
        await copiar.focus();
        await page.keyboard.press('Enter');
        await expect(copiar).toHaveAttribute('data-estado', 'copiado');
        expect(await textoCopiado(page)).toBe(PYTHON);
        await expect(page.getByTestId('anunciador-polite')).toHaveText('Código Python copiado.');
        await expect(copiar).toHaveAttribute('data-estado', 'pronto', { timeout: 5000 });

        // O botão dentro do item de lista copia sem abrir a anotação do item.
        await page.getByRole('button', { name: 'Copiar código Bash' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(await textoCopiado(page)).toBe('echo "$HOME" # pasta do usuário');

        // Nem a página nem o <main> rolam para o lado.
        const larguras = await page.evaluate(() => {
            const main = document.querySelector('main');
            return { doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth], main: [main.scrollWidth, main.clientWidth] };
        });
        expect(larguras.doc[0], JSON.stringify(larguras)).toBeLessThanOrEqual(larguras.doc[1]);
        expect(larguras.main[0], JSON.stringify(larguras)).toBeLessThanOrEqual(larguras.main[1]);

        // Contraste medido das cores do código e axe só no texto da apostila, nos dois temas.
        for (const resultado of await auditarTemas(page, 'Código da apostila a 375 px', { incluir: ['article.prose-iclass'] })) {
            esperarSemViolacoes(resultado);
            expect(resultado.contraste.medidos, descreverResultado(resultado)).toBeGreaterThan(0);
        }
        for (const tema of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: tema });
            await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
            const medida = await contrasteDoCodigo(page);
            for (const [kind, valor] of Object.entries(medida)) {
                expect(valor, `tk-${kind} no tema ${tema}`).not.toBeNull();
                expect(valor.razao, `tk-${kind} no tema ${tema}: ${JSON.stringify(valor)}`).toBeGreaterThanOrEqual(4.5);
            }
        }
    } finally {
        await context.close();
    }
});

test('[UC-CONTEUDO-003] sem a API de copiar e sem o execCommand, o Copiar abre o ManualCopyModal com o código', async ({ browser, request }) => {
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser);
    try {
        // O navegador que recusa os dois caminhos (http://IP da sala com o copiar bloqueado).
        await context.addInitScript(() => {
            Object.defineProperty(window, 'isSecureContext', { configurable: true, get: () => false });
            Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => undefined });
            document.execCommand = () => false;
        });
        await abrirUnidade(page);
        await page.getByRole('button', { name: 'Copiar código Excel' }).click();
        const dialogo = page.getByRole('dialog', { name: 'Selecione e copie (Ctrl+C)' });
        await expect(dialogo).toBeVisible();
        const campo = dialogo.getByLabel('Código Excel');
        await expect(campo).toHaveValue('=SE(A2>=7; "Aprovado"; "Recuperação")');
        await expect(campo).toBeFocused();
        await dialogo.getByRole('button', { name: 'Pronto' }).click();
        await expect(dialogo).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Copiar código Excel' })).toBeFocused();
    } finally {
        await context.close();
    }
});

// Ajuste 1 do AG6: o termo da Busca (?busca=) marcado dentro do código herdava a cor do
// token (mark.busca-marca { color: inherit } no index.css) sobre o fundo amarelado da marca
// e caía abaixo de 4,5:1 (comentário e nome de função). O fundo da marca é semitransparente
// (o axe só diz "incompleto"): a conta compõe a marca sobre o fundo do <pre>.
async function contrasteDasMarcas(page) {
    return page.evaluate(() => {
        // rgb()/rgba() em 0-255 ou color(srgb r g b / a) em 0-1.
        const parse = (value) => {
            const nums = (value.match(/[\d.]+/g) || []).map(Number);
            if (value.startsWith('color(')) return { rgb: nums.slice(0, 3).map(v => v * 255), a: nums.length > 3 ? nums[3] : 1 };
            return { rgb: nums.slice(0, 3), a: nums.length > 3 ? nums[3] : 1 };
        };
        const lum = ([r, g, b]) => {
            const c = [r, g, b].map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
            return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        };
        const ratio = (a, b) => {
            const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
            return (x + 0.05) / (y + 0.05);
        };
        return [...document.querySelectorAll('article pre mark.busca-marca')].map((mark) => {
            const pre = parse(getComputedStyle(mark.closest('pre')).backgroundColor);
            const fundo = parse(getComputedStyle(mark).backgroundColor);
            const composto = fundo.rgb.map((v, i) => fundo.a * v + (1 - fundo.a) * pre.rgb[i]);
            const cor = parse(getComputedStyle(mark).color).rgb;
            const token = mark.parentElement.className;
            return { texto: mark.textContent, token, razao: Math.round(ratio(cor, composto) * 100) / 100 };
        });
    });
}

test('[UC-CONTEUDO-003] termo da Busca marcado dentro do código realçado continua com contraste de 4,5:1 nos dois temas', async ({ browser, request }) => {
    await gravarApostila(request);
    const { context, page } = await entrarComoAluno(browser);
    try {
        for (const termo of ['arredondar', 'sum']) {
            await page.goto(`/aluno/modulos?unidade=${UNIT}&busca=${termo}`);
            await expect(page.locator('article.prose-iclass h1')).toHaveText('Código na apostila', { timeout: 15000 });
            await expect(page.locator('article pre mark.busca-marca').first()).toHaveText(termo);
            for (const tema of ['light', 'dark']) {
                await page.emulateMedia({ colorScheme: tema });
                await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
                const marcas = await contrasteDasMarcas(page);
                expect(marcas.length).toBeGreaterThan(0);
                // A marca fica dentro do span do token (comentário e função), e o texto dela
                // passa de 4,5:1 sobre a marca composta no fundo do bloco.
                expect(marcas.some(m => /tk-(com|fn)/.test(m.token)), JSON.stringify(marcas)).toBe(true);
                for (const marca of marcas) expect(marca.razao, `${termo} no tema ${tema}: ${JSON.stringify(marca)}`).toBeGreaterThanOrEqual(4.5);
            }
        }
    } finally {
        await context.close();
    }
});
