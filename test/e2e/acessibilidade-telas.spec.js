// Varredura de acessibilidade de todas as telas (fase 4, AG23; ACS-20 e ENG-16, contrato K2 do
// G5). Este spec lê as rotas de web/src/App.jsx (atributo path dos <Route>, com os de dentro
// somados aos de fora) e audita cada tela pelo helper único test/e2e/support/acessibilidade.js
// (auditarTela, com o fundo e a animação neutralizados para o axe medir o contraste):
//   - tema claro e escuro a 1280 px e tema claro a 375 px, com a página sem rolagem lateral a
//     375 px;
//   - a prova do aluno em andamento e o Monitor com essa aplicação aberta (cenário próprio, no
//     fim do arquivo).
//
// Rota nova em App.jsx entra sozinha na varredura. Se ela tem parâmetro (:id), precisa de uma
// entrada no mapa PARAMETROS (de onde vem o valor); se não pode ser auditada, de uma entrada em
// EXCLUIDAS com o motivo. Rota sem nenhuma das duas reprova o primeiro teste deste arquivo.
// Cada trilha escreve só no bloco dela, nos dois mapas.
//
// O que reprova:
//   - violação do axe (WCAG 2.0, 2.1 e 2.2, A e AA) acima da dívida da tela registrada em
//     test/e2e/acessibilidade-divida.json: regra que não estava lá, ou mais elementos com a
//     regra do que lá;
//   - falso verde: mais de 25% dos nós de contraste "incompletos" (o axe não conseguiu medir);
//   - a 375 px, a página rolando para o lado;
//   - a tela que não abre no endereço pedido (redirecionou para outro lugar, por exemplo o
//     login ou o painel) ou que não termina de carregar.
//
// A dívida conta, por tela, por tema e largura e por regra, os ELEMENTOS DISTINTOS com a
// violação: o alvo do axe sem os índices de posição (:nth-child, :nth-of-type), sem os números
// dos ids e sem o valor dos atributos. Assim cinco linhas iguais de uma tabela, os trinta dias
// do calendário ou o botão "Marcar <nome>" de cada aluno contam uma vez, e a dívida não muda
// com a quantidade de linhas nem com o dia do mês. As telas que mudam com o relógio do
// servidor (Dashboard e Chamada) abrem sempre no mesmo estado (ver PARAMETROS), e a Auditoria,
// com uma lista fixa: conferido numa segunda às 9h30, numa segunda às 20h e num domingo às 5h.
// A dívida vale para os dados da semente da demonstração: um spec que roda antes e cadastra
// outro tipo de registro (um aluno sem nenhuma chamada, por exemplo) pode acrescentar um
// elemento numa tela. Por isso a varredura roda sozinha (job de acessibilidade) ou logo depois
// do acessibilidade-helper.spec.js, na ordem alfabética da e2e inteira, que não cadastra nada.
// Quando a contagem cai, o teste só avisa no console (contrato D5 do G5): quem
// corrige não edita a dívida. Só a trilha D e a integradora apertam, nas junções, rodando
// este spec com -u (--update-snapshots): a dívida das telas que rodaram é gravada de novo
// com o que foi medido, e a das telas que sumiram do App.jsx sai do arquivo.
//   ICLASS_REPO=<pasta> npx playwright test -c <config> acessibilidade-telas.spec.js -u
//
// Estado da demonstração: o exam-flow.spec.js termina com a "Prova E2E fluxo editada" aberta
// para a 1DES, e a semente (/api/test/seed) não fecha aplicação que ela não criou. Com uma
// prova aberta, todas as telas do aluno ganham a faixa "Prova disponível", e a contagem
// passaria a depender da ordem dos specs. Por isso o beforeAll, depois da semente, encerra
// toda aplicação em andamento (sala de espera, em andamento ou pausada), descartando as
// tentativas abertas; a prova ativa é aberta de propósito só no cenário dela e encerrada no
// fim (fica fechada para os specs seguintes).
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const {
    auditarTela,
    auditarTemas,
    descreverResultado,
    LIMITE_INCOMPLETO_CONTRASTE,
} = require('./support/acessibilidade');

const RAIZ = path.resolve(__dirname, '..', '..');
const ARQUIVO_APP = path.join(RAIZ, 'web', 'src', 'App.jsx');
const ARQUIVO_DIVIDA = path.join(__dirname, 'acessibilidade-divida.json');

const CURSO = 'curso_legacy_01';
const TURMA = '1DES';
const PROVA = 'Avaliacao_FUTEC_5';
const ADMIN = { email: 'admin@teste.local', password: 'teste' };
const ALUNO = { email: 'aluno@teste.local', password: 'teste' };
const PROFESSOR = 'professor@teste.local';

const LARGO = { width: 1280, height: 800 };
const ESTREITO = { width: 375, height: 812 };
// As três medidas de cada tela, na ordem em que rodam; o nome é a chave na dívida.
const VARIANTES = ['claro 1280', 'escuro 1280', 'claro 375'];

// Status da aplicação que deixam a prova aberta para a turma (ACTIVE_APPLICATION_STATUSES
// de backend/utils/examApplications.js).
const STATUS_ABERTOS = new Set(['waiting', 'running', 'paused']);

// ---------------------------------------------------------------------------------------
// Rotas com parâmetro (ou com preparo próprio). A chave é o caminho completo, como a
// varredura o monta a partir do App.jsx. Cada entrada diz:
//   params(dados): o valor de cada :parâmetro, tirado dos dados da demonstração que o
//     beforeAll busca pela API (dados.aluno, dados.entrega, dados.tarefa, dados.escola,
//     dados.certificado, dados.curso, dados.turma, dados.professor);
//   preparar(page, dados) (opcional): roda antes de abrir a tela (por exemplo, page.route);
//   pronta(page) (opcional): confere, depois de abrir, que a tela mostrou o registro pedido;
//   cenario (opcional): a rota é auditada num cenário próprio deste arquivo, não no laço.
// ---------------------------------------------------------------------------------------
// A ficha e os resultados abriram a aluna da demonstração (aluno@teste.local).
const daAluna = (page) => expect(page.getByText('Alice Aluna').first()).toBeVisible({ timeout: 15000 });

const PARAMETROS = {
    // --- fundação (AG23) ---
    '/tarefas/:id': { params: (d) => ({ id: d.tarefa }) },
    '/tarefas/:id/editar': { params: (d) => ({ id: d.tarefa }) },
    '/resultados/aluno/:studentId': { params: (d) => ({ studentId: d.aluno }), pronta: daAluna },
    '/resultados/aluno/:studentId/prova/:submissionId': { params: (d) => ({ studentId: d.aluno, submissionId: d.entrega }), pronta: daAluna },
    '/turmas/:courseId/:className/assistente': { params: (d) => ({ courseId: d.curso, className: d.turma }) },
    '/turmas/:courseId/:className/grupos': { params: (d) => ({ courseId: d.curso, className: d.turma }) },
    '/diretorio/:id': { params: (d) => ({ id: d.aluno }), pronta: daAluna },
    '/alunos/:id': { params: (d) => ({ id: d.aluno }), pronta: daAluna },
    '/admins/:email': { params: (d) => ({ email: d.professor }) },
    '/escolas/:id': { params: (d) => ({ id: d.escola }) },
    '/validar/:codigo': { params: (d) => ({ codigo: d.certificado }) },
    '/aluno/atividades/:id': { params: (d) => ({ id: d.tarefa }) },
    // A prova precisa de aplicação aberta e tentativa iniciada: cenário "prova ativa" abaixo.
    '/aluno/prova/:examKey': { cenario: 'prova ativa' },
    // O assistente de primeiro uso só abre numa instalação nova (origem 'instalacao-nova',
    // assistente pendente); na demonstração ele leva ao Dashboard. A resposta do checklist é
    // trocada pela de uma instalação nova (só os três campos que o assistente lê) e a tela é
    // auditada no passo 1. O passo a passo inteiro num servidor vazio é do primeiro-uso.spec.js.
    '/bem-vindo': {
        preparar: async (page) => {
            await page.route('**/api/admin/setup/checklist', async (route) => {
                const resposta = await route.fetch();
                const corpo = await resposta.json();
                await route.fulfill({
                    response: resposta,
                    json: { ...corpo, origem: 'instalacao-nova', assistentePendente: true, licencaPendente: false },
                });
            });
        },
    },
    // A Auditoria lista tudo o que aconteceu no servidor desde que ele subiu, e o que os
    // specs de antes fizeram (alunos cadastrados, provas abertas e encerradas) muda a lista e
    // as cores das etiquetas: a dívida dependeria da ordem dos specs. A lista que a tela
    // recebe é trocada por uma fixa, com um registro de cada categoria que o servidor
    // devolve nos filtros (cada etiqueta e cada linha da tela à vista uma vez); o resto da
    // resposta (filtros, contagens) é o do servidor.
    '/auditoria': { preparar: (page) => fixarListaDaAuditoria(page) },
    // Telas que mudam com o relógio do servidor: num dia de aula, no horário da aula, o
    // Dashboard mostra a aula em curso e a Chamada mostra a turma com as aulas do dia; no
    // fim de semana e de madrugada, não (medido no AG23: 5 elementos a mais no Dashboard e
    // 62 na Chamada numa segunda às 9h30 do que num domingo às 5h). Para a dívida não
    // depender do dia nem da hora em que a varredura roda, as duas abrem sempre no mesmo
    // estado: o Dashboard com a 2ª aula em curso e a chamada ainda não lançada (a resposta
    // de /api/admin/dashboard/now, no resto a do servidor), e a Chamada num dia letivo que
    // já passou (o "hoje" da escola trocado pela quarta-feira da semana passada; a semente
    // grava a presença dos 16 dias letivos antes de hoje).
    '/': { preparar: (page) => fixarAulaEmCurso(page) },
    '/chamada': { preparar: (page) => fixarDiaLetivoPassado(page) },
    // --- fase 4 — trilha A ---
    // --- fase 4 — trilha B ---
    // --- fase 4 — trilha C ---
    // --- fase 4 — trilha D ---
};

async function fixarAulaEmCurso(page) {
    await page.route(/\/api\/admin\/dashboard\/now\?/, async (route) => {
        const resposta = await route.fetch();
        const corpo = await resposta.json();
        await route.fulfill({
            response: resposta,
            json: {
                ...corpo,
                aula: { ordem: 2, disciplinaId: 'FUTEC', nome: 'Fundamentos de TI', inicio: '08:50', fim: '09:50', toleranciaMin: 15, chamadaStatus: 'nao_lancada' },
                proximaAula: null,
                naoLetivo: null,
                foraDoPeriodo: false,
            },
        });
    });
}

// Quarta-feira da semana passada (de 7 a 13 dias antes), no formato AAAA-MM-DD.
function quartaDaSemanaPassada(hoje) {
    const data = new Date(`${hoje}T12:00:00Z`);
    data.setUTCDate(data.getUTCDate() - 7);
    while (data.getUTCDay() !== 3) data.setUTCDate(data.getUTCDate() - 1);
    return data.toISOString().slice(0, 10);
}

async function fixarDiaLetivoPassado(page) {
    await page.route(/\/api\/settings\/public(\?|$)/, async (route) => {
        const resposta = await route.fetch();
        const corpo = await resposta.json();
        const hoje = /^\d{4}-\d{2}-\d{2}$/.test(String(corpo.today || '')) ? corpo.today : new Date().toISOString().slice(0, 10);
        await route.fulfill({ response: resposta, json: { ...corpo, today: quartaDaSemanaPassada(hoje) } });
    });
}

async function fixarListaDaAuditoria(page) {
    await page.route(/\/api\/admin\/audit\?/, async (route) => {
        const resposta = await route.fetch();
        const corpo = await resposta.json();
        const categorias = (corpo.facets && corpo.facets.categories) || [{ value: 'other', label: 'Outros' }];
        const quando = Date.parse('2026-11-30T13:00:00.000Z');
        const items = categorias.map((categoria, indice) => ({
            id: `varredura_${indice + 1}`,
            timestamp: quando - indice * 3600000,
            action: `varredura_${categoria.value}`,
            label: `Registro de exemplo: ${categoria.label}`,
            category: categoria.value,
            categoryLabel: categoria.label,
            actor: PROFESSOR,
            actorName: 'Paulo Professor',
            studentEmail: indice % 2 ? ALUNO.email : null,
            studentName: indice % 2 ? 'Alice Aluna' : null,
            courseName: 'Curso Técnico em TI (Legado)',
            studentClass: TURMA,
            examTitle: categoria.value === 'exam' ? 'Prova de exemplo' : null,
            field: indice % 3 === 0 ? 'Nota' : null,
            oldValue: indice % 3 === 0 ? '6,0' : null,
            newValue: indice % 3 === 0 ? '7,5' : null,
            reason: indice % 4 === 0 ? 'Correção de digitação.' : null,
            before: null,
            after: null,
            details: indice % 5 === 0 ? { origem: 'varredura' } : null,
        }));
        // Só a primeira página (offset 0): "Carregar mais" não aparece.
        await route.fulfill({ response: resposta, json: { ...corpo, items, total: items.length, offset: 0 } });
    });
}

// Rotas que a varredura não audita, com o motivo (texto obrigatório).
const EXCLUIDAS = {
    // --- fundação (AG23) ---
    '*': 'não é tela: qualquer endereço desconhecido redireciona para /login, que é auditado',
    // --- fase 4 — trilha A ---
    // --- fase 4 — trilha B ---
    // --- fase 4 — trilha C ---
    // --- fase 4 — trilha D ---
};

// ---------------------------------------------------------------------------------------
// Leitura das rotas do App.jsx
// ---------------------------------------------------------------------------------------

// Fim da tag que começa em `inicio` (logo depois de "<Route"): o '>' fora de chaves e de
// aspas (o element={<Outra />} tem '>' dentro). Devolve { fim, atributos, autoFechada }.
function fimDaTag(fonte, inicio) {
    let profundidade = 0;
    let aspas = null;
    for (let i = inicio; i < fonte.length; i += 1) {
        const c = fonte[i];
        if (aspas) {
            if (c === '\\') { i += 1; continue; }
            if (c === aspas) aspas = null;
            continue;
        }
        if (c === '"' || c === "'" || c === '`') { aspas = c; continue; }
        if (c === '{') profundidade += 1;
        else if (c === '}') profundidade -= 1;
        else if (c === '>' && profundidade === 0) {
            const autoFechada = fonte[i - 1] === '/';
            return { fim: i + 1, atributos: fonte.slice(inicio, autoFechada ? i - 1 : i), autoFechada };
        }
    }
    throw new Error('App.jsx: <Route sem fim da tag.');
}

// Atributos de primeiro nível (o que está dentro de {...} vira espaço).
function atributosDeTopo(atributos) {
    let profundidade = 0;
    let saida = '';
    for (const c of atributos) {
        if (c === '{') profundidade += 1;
        if (profundidade > 0) saida += ' ';
        else saida += c;
        if (c === '}') profundidade -= 1;
    }
    return saida;
}

function juntarCaminho(base, proprio) {
    if (proprio === '*') return base ? `${base}/*` : '*';
    if (proprio.startsWith('/')) return proprio;
    const junto = `${base}/${proprio}`.replace(/\/+/g, '/');
    return junto.length > 1 ? junto.replace(/\/$/, '') : junto;
}

/**
 * Rotas de tela do App.jsx, uma por endereço (as de layout sem path nem index ficam de fora).
 * @returns {{ caminho: string, papel: 'admin'|'aluno'|'publica', administrador: boolean }[]}
 */
function lerRotasDoApp(fonte) {
    // Comentários fora: {/* ... */} do JSX, /* ... */ e // até o fim da linha.
    const limpa = fonte
        .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, ' ')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/^\s*\/\/.*$/gm, ' ');
    const rotas = [];
    const pilha = [];
    const marcas = /<Route\b|<\/Route\s*>/g;
    let marca;
    while ((marca = marcas.exec(limpa))) {
        if (marca[0].startsWith('</')) {
            pilha.pop();
            continue;
        }
        const { fim, atributos, autoFechada } = fimDaTag(limpa, marca.index + marca[0].length);
        marcas.lastIndex = fim;
        const topo = atributosDeTopo(atributos);
        const proprio = (/\bpath="([^"]*)"/.exec(topo) || [])[1];
        const indice = /\bindex\b/.test(topo);
        const base = pilha.length ? pilha[pilha.length - 1].caminho : '';
        const caminho = proprio !== undefined ? juntarCaminho(base, proprio) : base;
        const elementos = [...pilha.map((item) => item.atributos), atributos].join('\n');
        // A rota de layout com path (/aluno, a prova) e a de índice dentro dela dão o mesmo
        // endereço: entra uma vez só.
        if ((proprio !== undefined || indice) && !rotas.some((rota) => rota.caminho === (caminho || '/'))) {
            rotas.push({
                caminho: caminho || '/',
                papel: /RequireRole\s+role="admin"/.test(elementos) ? 'admin'
                    : /RequireRole\s+role="student"/.test(elementos) ? 'aluno' : 'publica',
                administrador: /<RequireAdministrator\b/.test(elementos),
            });
        }
        if (!autoFechada) pilha.push({ caminho, atributos });
    }
    return rotas;
}

/**
 * Problemas de cobertura: rota com parâmetro sem PARAMETROS nem EXCLUIDAS, exclusão sem
 * motivo, rota nos dois mapas e entrada de rota que não existe mais no App.jsx.
 */
function conferirCobertura(rotas, parametros, excluidas) {
    const problemas = [];
    const caminhos = new Set(rotas.map((rota) => rota.caminho));
    for (const { caminho } of rotas) {
        const temParametro = caminho.includes(':') || caminho.includes('*');
        if (temParametro && !(caminho in parametros) && !(caminho in excluidas)) {
            problemas.push(`${caminho}: rota com parâmetro sem entrada em PARAMETROS (de onde vem o valor) nem em EXCLUIDAS (com o motivo), no bloco da sua trilha em test/e2e/acessibilidade-telas.spec.js`);
        }
        if (caminho in parametros && caminho in excluidas) problemas.push(`${caminho}: está em PARAMETROS e em EXCLUIDAS; fica só num dos dois`);
    }
    for (const [caminho, motivo] of Object.entries(excluidas)) {
        if (typeof motivo !== 'string' || motivo.trim().length < 10) problemas.push(`${caminho}: exclusão sem motivo (escreva por que a tela não pode ser auditada)`);
        if (!caminhos.has(caminho)) problemas.push(`${caminho}: está em EXCLUIDAS, mas não existe mais no App.jsx; tire a entrada`);
    }
    for (const [caminho, entrada] of Object.entries(parametros)) {
        if (!caminhos.has(caminho)) problemas.push(`${caminho}: está em PARAMETROS, mas não existe mais no App.jsx; tire a entrada`);
        const nomes = (caminho.match(/:(\w+)/g) || []).map((nome) => nome.slice(1));
        if (nomes.length && !entrada.cenario && typeof entrada.params !== 'function') problemas.push(`${caminho}: a entrada em PARAMETROS precisa de params(dados) com ${nomes.join(', ')}`);
    }
    return problemas;
}

function preencherCaminho(caminho, valores) {
    return caminho.replace(/:(\w+)/g, (_, nome) => {
        const valor = valores[nome];
        if (valor === undefined || valor === null || valor === '') throw new Error(`${caminho}: PARAMETROS não deu valor para :${nome}`);
        return encodeURIComponent(String(valor));
    });
}

// ---------------------------------------------------------------------------------------
// Dívida
// ---------------------------------------------------------------------------------------

// Alvo do axe sem o que muda com a posição ou com os dados: os índices (:nth-child,
// :nth-of-type), os números dos ids (#dia-2026-12-06) e o valor dos atributos
// ([aria-label="Marcar Alice"] e [aria-label="Marcar Bruno"] são o mesmo botão). O colchete
// escapado de uma classe do Tailwind (.text-\[10px\]) é classe, e fica como está.
function normalizarAlvo(alvo) {
    return String(alvo)
        .replace(/:nth-(?:last-)?(?:child|of-type)\([^)]*\)/g, '')
        .replace(/#(?:\\.|[\w-])+/g, (id) => id.replace(/\d+/g, 'N'))
        .replace(/(?<!\\)\[([\w:-]+)(?:[~|^$*]?=(?:"[^"]*"|'[^']*'|[^\]]*))?\]/g, '[$1]')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Por regra, quantos elementos distintos (alvo normalizado) têm a violação. */
function medirViolacoes(resultado) {
    const medida = {};
    for (const violacao of resultado.violacoes) {
        medida[violacao.id] = new Set(violacao.alvos.map(normalizarAlvo)).size;
    }
    return medida;
}

/**
 * Compara a medida de uma tela, num tema e largura, com a dívida registrada.
 * @returns {{ problemas: string[], avisos: string[] }} problemas reprovam; avisos só aparecem
 */
function compararComDivida(medida, divida = {}) {
    const problemas = [];
    const avisos = [];
    for (const [regra, quantos] of Object.entries(medida)) {
        const limite = Number(divida[regra]) || 0;
        if (quantos > limite) {
            problemas.push(limite
                ? `${regra}: ${quantos} elementos, acima da dívida (${limite})`
                : `${regra}: ${quantos} ${quantos === 1 ? 'elemento' : 'elementos'} com uma regra que não estava na dívida`);
        } else if (quantos < limite) {
            avisos.push(`${regra}: ${quantos} elementos, abaixo da dívida (${limite})`);
        }
    }
    for (const [regra, limite] of Object.entries(divida)) {
        if (!(regra in medida) && Number(limite) > 0) avisos.push(`${regra}: nenhum elemento, abaixo da dívida (${limite})`);
    }
    return { problemas, avisos };
}

function lerDivida() {
    if (!fs.existsSync(ARQUIVO_DIVIDA)) return { telas: {} };
    return JSON.parse(fs.readFileSync(ARQUIVO_DIVIDA, 'utf8'));
}

function ordenar(objeto) {
    return Object.fromEntries(Object.keys(objeto).sort().map((chave) => [chave, objeto[chave]]));
}

// -u (--update-snapshots): grava a dívida com o que foi medido nesta rodada.
function atualizando(testInfo) {
    return ['all', 'changed'].includes(testInfo.config.updateSnapshots);
}

// Medidas desta rodada, uma por arquivo: o processo do Playwright que roda os testes troca
// de worker depois de uma falha, e o que estava só na memória se perderia. A pasta leva o
// número do processo que coordena a rodada (o mesmo para todos os workers dela).
const PASTA_MEDIDAS = path.join(RAIZ, 'test-results', `acessibilidade-divida-${process.ppid}`);

function guardarMedida(tela, medidas) {
    fs.mkdirSync(PASTA_MEDIDAS, { recursive: true });
    const nome = `${Buffer.from(tela).toString('base64url')}.json`;
    fs.writeFileSync(path.join(PASTA_MEDIDAS, nome), JSON.stringify({ tela, medidas }));
}

function gravarDivida(telasValidas, versaoAxe) {
    if (!fs.existsSync(PASTA_MEDIDAS)) return;
    const atual = lerDivida();
    const telas = { ...(atual.telas || {}) };
    for (const nome of fs.readdirSync(PASTA_MEDIDAS)) {
        const { tela, medidas } = JSON.parse(fs.readFileSync(path.join(PASTA_MEDIDAS, nome), 'utf8'));
        telas[tela] = Object.fromEntries(VARIANTES.map((variante) => [variante, ordenar(medidas[variante] || {})]));
    }
    for (const tela of Object.keys(telas)) if (!telasValidas.has(tela)) delete telas[tela];
    const divida = {
        _leia: 'Dívida de acessibilidade por tela (fase 4, AG23; contrato K2 do G5), lida por test/e2e/acessibilidade-telas.spec.js. Para cada tela (a rota do App.jsx ou o cenário), em cada tema e largura, quantos elementos distintos têm cada regra do axe (o alvo sem os índices de posição). O spec só reprova quando sobe. Só a trilha D e a integradora apertam, rodando o spec com -u; quem corrige não edita este arquivo.',
        axe: versaoAxe || atual.axe || null,
        telas: ordenar(telas),
    };
    fs.writeFileSync(ARQUIVO_DIVIDA, `${JSON.stringify(divida, null, 2)}\n`);
    fs.rmSync(PASTA_MEDIDAS, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------------------
// Sessões e dados da demonstração
// ---------------------------------------------------------------------------------------

async function sessaoAdmin(request) {
    const resposta = await request.post('/api/session/admin-login', { data: ADMIN });
    expect(resposta.ok(), `login do administrador pela API: ${resposta.status()}`).toBe(true);
    return { 'x-admin-session': (await resposta.json()).sessionToken };
}

async function lerJson(request, url, headers) {
    const resposta = await request.get(url, { headers });
    expect(resposta.ok(), `${url}: ${resposta.status()}`).toBe(true);
    return resposta.json();
}

// Encerra toda aplicação aberta (vazamento do exam-flow.spec.js; ver o cabeçalho).
async function encerrarAplicacoesAbertas(request, headers) {
    const { applications = [] } = await lerJson(request, '/api/admin/exam-applications?view=summary', headers);
    for (const aplicacao of applications.filter((item) => STATUS_ABERTOS.has(item.status))) {
        const resposta = await request.post(`/api/admin/exam-applications/${encodeURIComponent(aplicacao.id)}/control`, {
            headers,
            data: { action: 'finish', inProgressPolicy: 'discard' },
        });
        expect(resposta.status(), `encerrar a aplicação ${aplicacao.id} (${aplicacao.examTitle || aplicacao.examKey})`).toBe(200);
    }
}

async function buscarDados(request, headers) {
    const consulta = `courseId=${encodeURIComponent(CURSO)}&studentClass=${encodeURIComponent(TURMA)}`;
    const alunos = await lerJson(request, `/api/admin/students?${consulta}`, headers);
    const aluno = alunos.find((item) => item.email === ALUNO.email);
    const entregas = await lerJson(request, `/api/admin/submissions?${consulta}`, headers);
    const entrega = entregas.find((item) => item.student && item.student.email === ALUNO.email);
    const { assignments = [] } = await lerJson(request, `/api/admin/assignments?courseId=${encodeURIComponent(CURSO)}&className=${encodeURIComponent(TURMA)}`, headers);
    const tarefa = assignments.find((item) => item.status === 'publicada') || assignments[0];
    const escolas = await lerJson(request, '/api/admin/schools', headers);
    const certificados = await lerJson(request, `/api/admin/certificates?${consulta}`, headers);
    const certificado = (certificados.alunos || [])
        .flatMap((item) => [item.certificado, ...(item.certificados || [])])
        .find((item) => item && item.codigo);
    const dados = {
        curso: CURSO,
        turma: TURMA,
        professor: PROFESSOR,
        aluno: aluno && aluno.id,
        entrega: entrega && entrega.id,
        tarefa: tarefa && tarefa.id,
        escola: Array.isArray(escolas) && escolas[0] ? escolas[0].id : null,
        certificado: certificado && certificado.codigo,
    };
    for (const [nome, valor] of Object.entries(dados)) expect(valor, `dado da demonstração "${nome}" para os parâmetros`).toBeTruthy();
    return dados;
}

async function entrarComoAdministrador(browser) {
    const contexto = await browser.newContext({ viewport: LARGO });
    const page = await contexto.newPage();
    await page.goto('/login');
    await page.getByRole('button', { name: 'Administrador', exact: true }).click();
    await expect(page).toHaveURL(/\/$/, { timeout: 15000 });
    // A escolha de curso e turma aparece depois que a lista de cursos chega.
    const escolha = page.getByRole('heading', { name: 'Selecione o curso e a turma' });
    const menu = page.getByRole('link', { name: 'Provas', exact: true });
    await expect(escolha.or(menu)).toBeVisible({ timeout: 15000 });
    if (await escolha.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: new RegExp(`Entrar em .+, turma ${TURMA}`) }).first().click();
    }
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.close();
    return contexto;
}

async function entrarComoAluno(browser) {
    const contexto = await browser.newContext({ viewport: LARGO });
    const page = await contexto.newPage();
    await page.goto('/login');
    await page.getByLabel('E-mail').fill(ALUNO.email);
    await page.getByLabel('Senha').fill(ALUNO.password);
    await page.getByRole('button', { name: 'Entrar como aluno' }).click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
    await page.close();
    return contexto;
}

// ---------------------------------------------------------------------------------------
// Auditoria de uma tela
// ---------------------------------------------------------------------------------------

// Abre a tela e espera ela carregar: o endereço é o pedido (sem redirecionar para o login ou
// para o painel), o <main> está à vista e não sobrou "Carregando..." nem "Validando
// sessão..." (PageLoading e SessionLoading). `pronta(page)` da entrada em PARAMETROS
// confere, se houver, que abriu o registro certo.
async function abrir(page, url, pronta = null) {
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    const esperado = new URL(url, 'http://x').pathname;
    await expect.poll(() => decodeURIComponent(new URL(page.url()).pathname), {
        message: `${url}: a tela redirecionou para outro endereço`,
        timeout: 5000,
    }).toBe(decodeURIComponent(esperado));
    await expect(page.locator('main').first(), `${url}: a tela não mostrou o conteúdo (<main>)`).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/^(Carregando|Validando sessão)\.\.\.$/), `${url}: a tela não terminou de carregar`).toHaveCount(0, { timeout: 15000 });
    if (pronta) await pronta(page);
}

async function rolagemLateral(page) {
    return page.evaluate(() => {
        const raiz = document.scrollingElement || document.documentElement;
        return { rolagem: raiz.scrollWidth, largura: raiz.clientWidth };
    });
}

/**
 * Mede uma tela nas três variantes. `reabrir(page)` leva a página de novo à tela (depois de
 * trocar a largura); sem ele, a largura muda com a tela aberta.
 * @returns {{ problemas: string[], avisos: string[], medidas: object, versaoAxe: string }}
 */
async function medirTela(page, nome, { reabrir = null, divida = {} } = {}) {
    const problemas = [];
    const avisos = [];
    const medidas = {};
    let versaoAxe = null;
    const conferir = (variante, resultado) => {
        versaoAxe = resultado.versaoAxe;
        const medida = medirViolacoes(resultado);
        medidas[variante] = medida;
        const comparacao = compararComDivida(medida, divida[variante]);
        for (const problema of comparacao.problemas) problemas.push(`${variante}: ${problema}\n${descreverResultado(resultado)}`);
        for (const aviso of comparacao.avisos) avisos.push(`${variante}: ${aviso}`);
        if (resultado.contraste.medidos > 0 && resultado.contraste.fracaoIncompleta > LIMITE_INCOMPLETO_CONTRASTE) {
            problemas.push(`${variante}: falso verde, o axe não conseguiu medir o contraste em mais de ${LIMITE_INCOMPLETO_CONTRASTE * 100}% dos nós\n${descreverResultado(resultado)}`);
        }
    };
    await page.setViewportSize(LARGO);
    if (reabrir) await reabrir(page);
    const [claro, escuro] = await auditarTemas(page, `${nome} a 1280 px`);
    conferir('claro 1280', claro);
    conferir('escuro 1280', escuro);
    await page.setViewportSize(ESTREITO);
    if (reabrir) await reabrir(page);
    conferir('claro 375', await auditarTela(page, `${nome} a 375 px`, { tema: 'claro' }));
    const { rolagem, largura } = await rolagemLateral(page);
    if (rolagem > largura + 1) problemas.push(`claro 375: a página rola para o lado (${rolagem} px de conteúdo em ${largura} px)`);
    return { problemas, avisos, medidas, versaoAxe };
}

function relatar(tela, { problemas, avisos, medidas }, testInfo) {
    for (const aviso of avisos) console.log(`[acessibilidade] ${tela}: dívida pode baixar — ${aviso}`);
    if (atualizando(testInfo)) {
        guardarMedida(tela, medidas);
        // Com -u só a dívida muda; falso verde, rolagem lateral e tela que não abre continuam
        // reprovando.
        problemas = problemas.filter((problema) => !/(acima da dívida|não estava na dívida)/.test(problema.split('\n')[0]));
    }
    expect(problemas, `Acessibilidade de ${tela}:\n${problemas.join('\n\n')}`).toEqual([]);
}

// ---------------------------------------------------------------------------------------
// Testes
// ---------------------------------------------------------------------------------------

const ROTAS = lerRotasDoApp(fs.readFileSync(ARQUIVO_APP, 'utf8'));
const NO_LACO = ROTAS.filter((rota) => !(rota.caminho in EXCLUIDAS) && !(PARAMETROS[rota.caminho] && PARAMETROS[rota.caminho].cenario));
const CENARIO_PROVA = 'prova ativa (/aluno/prova/:examKey)';
const CENARIO_MONITOR = 'Monitor com aplicação aberta (/monitor?applicationId=)';
const TELAS_VALIDAS = new Set([...NO_LACO.map((rota) => rota.caminho), CENARIO_PROVA, CENARIO_MONITOR]);

let contextos = null;
let dados = null;
let divida = null;

test.beforeAll(async ({ browser, request }) => {
    test.setTimeout(120000);
    expect((await request.post('/api/test/seed')).ok(), 'semente da demonstração').toBe(true);
    const headers = await sessaoAdmin(request);
    await encerrarAplicacoesAbertas(request, headers);
    dados = await buscarDados(request, headers);
    divida = lerDivida().telas || {};
    contextos = {
        admin: await entrarComoAdministrador(browser),
        aluno: await entrarComoAluno(browser),
        publica: await browser.newContext({ viewport: LARGO }),
    };
});

test.afterAll(async ({}, testInfo) => {
    if (contextos) for (const contexto of Object.values(contextos)) await contexto.close().catch(() => {});
    if (atualizando(testInfo)) gravarDivida(TELAS_VALIDAS, lerDivida().axe || require('axe-core').version);
});

test('[UC-ACESSIBILIDADE-002] toda rota do App.jsx está na varredura: parâmetro em PARAMETROS ou exclusão com motivo', () => {
    // O leitor do App.jsx acha as telas conhecidas (se ele quebrar, a varredura ficaria vazia
    // e verde).
    const caminhos = ROTAS.map((rota) => rota.caminho);
    expect(ROTAS.length).toBeGreaterThanOrEqual(50);
    for (const conhecida of ['/', '/login', '/monitor', '/resultados/aluno/:studentId/prova/:submissionId', '/aluno', '/aluno/prova/:examKey', '/aluno/modulos', '/lgpd', '*']) {
        expect(caminhos, `rota ${conhecida} lida do App.jsx`).toContain(conhecida);
    }
    expect(ROTAS.find((rota) => rota.caminho === '/lgpd')).toMatchObject({ papel: 'admin', administrador: true });
    expect(ROTAS.find((rota) => rota.caminho === '/aluno/caderno')).toMatchObject({ papel: 'aluno', administrador: false });
    expect(ROTAS.find((rota) => rota.caminho === '/termos')).toMatchObject({ papel: 'publica' });
    expect(new Set(caminhos).size, 'um endereço aparece uma vez só').toBe(caminhos.length);

    expect(conferirCobertura(ROTAS, PARAMETROS, EXCLUIDAS)).toEqual([]);

    // A conferência reprova de verdade: rota nova com parâmetro sem entrada, exclusão sem
    // motivo e entradas de rota que saiu do App.jsx.
    const comNova = lerRotasDoApp(`
        <Routes>
          <Route element={<RequireRole role="admin"><AppShell /></RequireRole>}>
            {/* comentário com <Route path="/falsa" /> não conta */}
            <Route path="relatorios/:id" element={<RequireAdminPath path="/relatorios"><Tela /></RequireAdminPath>} />
            <Route path="painel" element={<Tela />} />
          </Route>
          <Route path="/aluno" element={<RequireRole role="student"><StudentShell /></RequireRole>}>
            <Route index element={<Inicio />} />
          </Route>
        </Routes>`);
    expect(comNova).toEqual([
        { caminho: '/relatorios/:id', papel: 'admin', administrador: false },
        { caminho: '/painel', papel: 'admin', administrador: false },
        { caminho: '/aluno', papel: 'aluno', administrador: false },
    ]);
    const problemas = conferirCobertura(comNova, { '/sumiu/:id': { params: () => ({ id: 1 }) } }, { '/painel': '' });
    expect(problemas.some((p) => p.startsWith('/relatorios/:id: rota com parâmetro sem entrada'))).toBe(true);
    expect(problemas.some((p) => p.startsWith('/painel: exclusão sem motivo'))).toBe(true);
    expect(problemas.some((p) => p.startsWith('/sumiu/:id: está em PARAMETROS, mas não existe mais'))).toBe(true);
});

test('[UC-ACESSIBILIDADE-002] dívida: regra nova ou contagem acima reprova, contagem abaixo só avisa; linhas iguais contam uma vez', ({}, testInfo) => {
    expect(compararComDivida({ 'color-contrast': 3 }, { 'color-contrast': 3 })).toEqual({ problemas: [], avisos: [] });
    expect(compararComDivida({ 'color-contrast': 4 }, { 'color-contrast': 3 }).problemas).toHaveLength(1);
    expect(compararComDivida({ 'button-name': 1 }, { 'color-contrast': 3 })).toEqual({
        problemas: ['button-name: 1 elemento com uma regra que não estava na dívida'],
        avisos: ['color-contrast: nenhum elemento, abaixo da dívida (3)'],
    });
    expect(compararComDivida({ 'color-contrast': 2 }, { 'color-contrast': 3 })).toEqual({
        problemas: [],
        avisos: ['color-contrast: 2 elementos, abaixo da dívida (3)'],
    });
    // Tela sem dívida registrada: qualquer violação reprova.
    expect(compararComDivida({ label: 1 }, undefined).problemas).toHaveLength(1);

    const medida = medirViolacoes({
        violacoes: [{
            id: 'color-contrast',
            alvos: [
                'tr:nth-child(1) > td:nth-child(3) > .text-subtle',
                'tr:nth-child(2) > td:nth-child(3) > .text-subtle',
                '#dia-2026-12-06 > .text-xs',
                '#dia-2026-12-07 > .text-xs',
                '.badge[data-status="2"]',
                '.badge[data-status="3"]',
                'button[aria-label="Marcar Alice como presente"]',
                'button[aria-label="Marcar Bruno como presente"]',
                '.text-\\[10px\\]',
                '.text-\\[11px\\]',
                '.text-primary',
            ],
        }],
    });
    expect(medida).toEqual({ 'color-contrast': 7 });
    expect(normalizarAlvo('li:nth-child(3) > .text-\\[10px\\][data-dia="2026-12-06"]')).toBe('li > .text-\\[10px\\][data-dia]');
    // Com -u o arquivo pode ainda não existir: ele é gravado no fim da rodada.
    if (!atualizando(testInfo)) expect(Object.keys(lerDivida().telas || {}).length, 'acessibilidade-divida.json com as telas').toBeGreaterThan(0);
});

for (const rota of NO_LACO) {
    test(`[UC-ACESSIBILIDADE-002] ${rota.caminho} (${rota.papel === 'publica' ? 'sem login' : rota.papel}): axe nos temas claro e escuro a 1280 px e claro a 375 px`, async ({}, testInfo) => {
        test.setTimeout(150000);
        const entrada = PARAMETROS[rota.caminho] || {};
        const url = preencherCaminho(rota.caminho, entrada.params ? entrada.params(dados) : {});
        const page = await contextos[rota.papel].newPage();
        try {
            if (entrada.preparar) await entrada.preparar(page, dados);
            const medida = await medirTela(page, rota.caminho, {
                reabrir: (p) => abrir(p, url, entrada.pronta),
                divida: divida[rota.caminho],
            });
            relatar(rota.caminho, medida, testInfo);
        } finally {
            await page.close();
        }
    });
}

// Prova do aluno em andamento e o Monitor com a aplicação aberta: uma aplicação por
// tentativa da prova da demonstração, aberta só aqui e encerrada no fim.
async function abrirAplicacao(request, headers) {
    const { applications = [] } = await lerJson(request, '/api/admin/exam-applications', headers);
    const semente = applications.find((item) => item.historyId === 'seed_history_futec_5');
    expect(semente, 'aplicação de demonstração da semente').toBeTruthy();
    const versao = semente.versionSnapshots[0];
    const historico = await request.post('/api/admin/exam-history/add', {
        headers,
        data: {
            studentClass: TURMA, courseId: CURSO, examKey: PROVA, type: 'online', label: 'Varredura de acessibilidade',
            questionNumbers: versao.questions.map((questao) => questao.originalNumber),
            printSnapshot: [{ version: 'A', questions: versao.questions }],
            durationMinutes: 40, waitingRoomMinutes: 0, maxAttempts: 1,
        },
    });
    expect(historico.status()).toBe(200);
    const criada = await request.post('/api/admin/exam-applications', {
        headers,
        data: {
            studentClass: TURMA, courseId: CURSO, examKey: PROVA, historyId: (await historico.json()).entry.id,
            applicationOptions: { timerMode: 'per_attempt', durationMinutes: 40, maxAttempts: 1, waitingRoomDuration: 0, tokenEnabled: false },
        },
    });
    expect(criada.status()).toBe(201);
    const id = (await criada.json()).application.id;
    expect((await request.post(`/api/admin/exam-applications/${id}/control`, { headers, data: { action: 'start' } })).status()).toBe(200);
    return id;
}

test('[UC-ACESSIBILIDADE-002] prova ativa do aluno e Monitor com a aplicação aberta: axe nos temas claro e escuro a 1280 px e claro a 375 px', async ({ browser, request }, testInfo) => {
    test.setTimeout(240000);
    const headers = await sessaoAdmin(request);
    const aplicacao = await abrirAplicacao(request, headers);
    // A prova num contexto próprio: entrar na prova marca a aba como a da prova, e o portal do
    // aluno dos outros testes não pode ser "outro aparelho" dela.
    const contextoProva = await entrarComoAluno(browser);
    const monitor = await contextos.admin.newPage();
    try {
        const prova = await contextoProva.newPage();
        await prova.goto(`/aluno/prova/${PROVA}?applicationId=${encodeURIComponent(aplicacao)}`);
        await prova.getByLabel('Li as instruções e estou pronto para iniciar esta tentativa.').check();
        await prova.getByRole('button', { name: 'Iniciar prova' }).click();
        await expect(prova.getByRole('button', { name: 'Enviar', exact: true })).toBeVisible({ timeout: 15000 });
        // Sem reabrir: recarregar a prova no meio da tentativa é outro caso (retomada). A
        // largura muda com a prova aberta (a tela se ajusta sozinha).
        const medidaProva = await medirTela(prova, CENARIO_PROVA, { divida: divida[CENARIO_PROVA] });
        await expect(prova.getByRole('button', { name: 'Enviar', exact: true }), 'a prova continua em andamento depois da auditoria').toBeVisible();

        const abrirMonitor = async (p) => {
            await abrir(p, `/monitor?applicationId=${encodeURIComponent(aplicacao)}`);
            await expect(p.getByText(/Alice Aluna/).first(), 'o Monitor mostra a aluna fazendo a prova').toBeVisible({ timeout: 15000 });
        };
        const medidaMonitor = await medirTela(monitor, CENARIO_MONITOR, { reabrir: abrirMonitor, divida: divida[CENARIO_MONITOR] });

        let falha = null;
        for (const [tela, medida] of [[CENARIO_PROVA, medidaProva], [CENARIO_MONITOR, medidaMonitor]]) {
            try { relatar(tela, medida, testInfo); } catch (erro) { falha = falha || erro; }
        }
        if (falha) throw falha;
    } finally {
        await monitor.close().catch(() => {});
        await contextoProva.close().catch(() => {});
        await request.post(`/api/admin/exam-applications/${encodeURIComponent(aplicacao)}/control`, {
            headers,
            data: { action: 'finish', inProgressPolicy: 'discard' },
        });
    }
});
