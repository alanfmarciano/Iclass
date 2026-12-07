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
//     test/e2e/acessibilidade-divida.json: regra que não estava lá, ou mais nós com a regra do
//     que lá;
//   - falso verde: mais de 25% dos nós de contraste "incompletos" (o axe não conseguiu medir);
//   - a 375 px, a página rolando para o lado: o documento ou o <main> (nas cascas do painel e
//     do aluno quem rola é o <main>, não o documento) e os ancestrais dele com rolagem própria.
//     Uma caixa de dentro que rola de lado de propósito (tabela larga, abas, bloco de código)
//     não conta. A medida é quantos pedaços de conteúdo passam da borda, e entra na dívida
//     como a regra "rolagem-lateral" do tema claro a 375 px (as telas que já rolavam de lado
//     quando a conferência passou a medir o <main> estão lá; nas outras, qualquer pedaço
//     reprova);
//   - a tela que não abre no endereço pedido (redirecionou para outro lugar, por exemplo o
//     login ou o painel) ou que não termina de carregar.
//
// Servidor próprio: a varredura sobe o servidor de demonstração num processo só dela (pasta de
// dados temporária, TEST_MODE, semente), e não usa o servidor da e2e. Assim o que os outros
// specs deixam (a prova que o exam-flow.spec.js deixa aberta para a 1DES, entregas, alunos,
// materiais) não chega às telas, e a contagem não depende da ordem dos specs. O relógio do
// servidor e o do navegador começam num instante fixo (INSTANTE_FIXO) e andam a partir dele:
// a semente, o Dashboard, a Chamada e os prazos não dependem do dia nem da hora da rodada.
//
// A dívida conta, por tela, por tema e largura e por regra, os NÓS com a violação (contrato D7
// do G5: contagem por tela e tema), sem juntar nós parecidos: uma coluna nova com contraste ruim
// ou um segundo botão sem nome numa lista sobem a contagem e reprovam. Com o servidor próprio e
// o relógio fixo os dados são sempre os da semente; o Dashboard e a Chamada abrem ainda num
// estado fixado (ver PARAMETROS), a Auditoria com uma lista fixa e o Monitor sempre com a
// mesma aplicação da semente.
// Quando a contagem cai, o teste só avisa no console (contrato D5 do G5): quem corrige não
// edita a dívida. Só a trilha D e a integradora mexem nela, nas junções, por variável de
// ambiente (o -u / --update-snapshots do Playwright NÃO mexe na dívida):
//   ICLASS_ACESSIBILIDADE_ATUALIZAR=1     aperta: grava a contagem das telas que rodaram quando
//                                         ela baixou e tira as telas que saíram do App.jsx; o
//                                         que subiu continua reprovando e não é gravado;
//   ICLASS_ACESSIBILIDADE_PERMITIR_NOVAS=1  junto com a de cima, aceita o que subiu (na criação
//                                         da dívida, na F0, ou quando a junção decide aceitar)
//                                         e lista no console cada contagem que subiu.
//   ICLASS_ACESSIBILIDADE_ATUALIZAR=1 ICLASS_REPO=<pasta> npx playwright test -c <config> acessibilidade-telas.spec.js
//   ICLASS_ACESSIBILIDADE_ALVOS=<arquivo.jsonl>  grava os alvos de cada regra por tela e variante
//                                         (quais nós contaram), para investigar uma subida.
//
// Plataforma: a dívida guarda a plataforma em que foi medida (o Chromium do Linux, como no job
// de acessibilidade do CI). As fontes de outra plataforma (o Windows do VALIDAR_ICLASS) mudam a
// medida de contraste e a largura do texto; lá o contraste (contagem e "incompleto") e a
// rolagem lateral acima de uma dívida que já existia só avisam, as outras regras e a rolagem
// lateral numa tela que não rolava continuam reprovando, e a dívida não pode ser regravada.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, request: clienteHttp } = require('@playwright/test');
const {
    auditarTela,
    auditarTemas,
    descreverResultado,
    LIMITE_INCOMPLETO_CONTRASTE,
} = require('./support/acessibilidade');
const proc = require('../backend/fixtures/server-process.js');

const RAIZ = path.resolve(__dirname, '..', '..');
const ARQUIVO_APP = path.join(RAIZ, 'web', 'src', 'App.jsx');
const ARQUIVO_DIVIDA = path.join(__dirname, 'acessibilidade-divida.json');
// O servidor de verdade pelo startServer, como "node backend/server.js" (o mesmo filho dos
// testes de servidor e do primeiro-uso.spec.js), com a conferência do build ligada e o relógio
// deslocado para INSTANTE_FIXO (support/servidor-varredura.js).
const SERVIDOR_FILHO = path.join(__dirname, 'support', 'servidor-varredura.js');
// Instante em que a varredura começa, no servidor e no navegador: uma quarta-feira de aula, às
// 10h de Brasília. O relógio anda a partir dele. Medido no AG23 (ajuste 1): com o relógio de
// verdade, numa segunda às 9h30 o Dashboard tinha um aluno a mais em risco (frequência com a
// aula do dia) do que num domingo; com o instante fixo, a contagem não muda com o dia nem a hora.
const INSTANTE_FIXO = Date.parse('2026-11-25T13:00:00.000Z');

const CURSO = 'curso_legacy_01';
const TURMA = '1DES';
const PROVA = 'Avaliacao_FUTEC_5';
// Histórico da aplicação preparada da PROVA que a semente cria (backend/routes/testmode.js).
const HISTORICO_DA_SEMENTE = 'seed_history_futec_5';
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
//     dados.certificado, dados.curso, dados.turma, dados.professor, dados.alunosDaTurma);
//   preparar(page, dados) (opcional): roda antes de abrir a tela (por exemplo, page.route);
//   pronta(page, dados) (opcional): confere, depois de abrir, que a tela mostrou o registro
//     pedido (e terminou de montar);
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
    // depender do dia nem da hora em que a varredura roda, o relógio do servidor e do
    // navegador começa num instante fixo (INSTANTE_FIXO) e, além disso, as duas abrem sempre no
    // mesmo estado (assim a mudança de INSTANTE_FIXO não as muda): o Dashboard com a 2ª aula em curso e a chamada ainda não lançada (a resposta
    // de /api/admin/dashboard/now, no resto a do servidor), e a Chamada num dia letivo que
    // já passou (o "hoje" da escola trocado pela quarta-feira da semana passada; a semente
    // grava a presença dos 16 dias letivos antes de hoje).
    '/': { preparar: (page) => fixarAulaEmCurso(page) },
    '/chamada': { preparar: (page) => fixarDiaLetivoPassado(page) },
    // O Monitor sem applicationId abre a primeira aplicação da lista da turma, e a lista vem do
    // servidor por createdAt decrescente. A semente cria três aplicações preparadas para a 1DES
    // no mesmo milissegundo ou em milissegundos vizinhos (a da FUTEC_5, 13 alunos; a agendada da
    // FECOP_4, 13; e a 2ª chamada da IRCOM_2, 4): qual delas abre mudava de uma semente para
    // outra (medido no AG23, ajuste 2: a da IRCOM_2 em 2 de 3 sementes, com 4 linhas em vez de
    // 13 e outro contraste). A lista que a tela recebe é reordenada com a preparada da FUTEC_5
    // na frente (o resto na ordem do servidor, desempatada pelo id), e a tela só é medida
    // com ela aberta e com todas as linhas que o servidor dá a ela.
    '/monitor': {
        preparar: (page, d) => fixarAplicacaoDoMonitor(page, d.aplicacaoDaSemente),
        pronta: (page, d) => monitorComAplicacao(page, { examKey: PROVA, applicationId: d.aplicacaoDaSemente, linhas: d.linhasDoMonitor, preparada: true }),
    },
    // --- fase 4 — trilha A ---
    // --- fase 4 — trilha B ---
    // --- fase 4 — trilha C ---
    // --- fase 4 — trilha D ---
};

// Ordem estável da lista de aplicações da turma que o Monitor lê (a carga inicial e a consulta
// de 5 s, as duas com view=summary): `primeira` na frente, o resto por createdAt decrescente
// (como o servidor) e, no empate, pelo id.
function ordenarAplicacoesDoMonitor(aplicacoes, primeira) {
    const posicao = (item) => (item && item.id === primeira ? 0 : 1);
    return [...aplicacoes].sort((a, b) => posicao(a) - posicao(b)
        || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        || String(a.id || '').localeCompare(String(b.id || '')));
}

async function fixarAplicacaoDoMonitor(page, aplicacao) {
    await page.route(/\/api\/admin\/exam-applications\?(?:.*&)?view=summary(?:&|$)/, async (route) => {
        const resposta = await route.fetch();
        const corpo = await resposta.json();
        const lista = Array.isArray(corpo.applications) ? corpo.applications : [];
        await route.fulfill({ response: resposta, json: { ...corpo, applications: ordenarAplicacoesDoMonitor(lista, aplicacao) } });
    });
}

// O Monitor abriu a aplicação pedida (a prova e o começo do id no cabeçalho, o estado) e a
// tabela tem todas as linhas que o monitor-status do servidor dá a ela. Abaixo de lg
// (1024 px, a varredura de 375 px) cada aluno é um cartão (fase 4, C2; D10 do G4), não uma
// linha da tabela: conta o que a largura mostra.
async function monitorComAplicacao(page, { examKey, applicationId, linhas, preparada = false }) {
    const cabecalho = page.locator('main');
    await expect(cabecalho.getByText(examKey, { exact: true }).first(), `o Monitor abriu a prova ${examKey}`).toBeVisible({ timeout: 15000 });
    await expect(cabecalho.getByText(applicationId.slice(0, 12), { exact: true }).first(), `o Monitor abriu a aplicação ${applicationId}`).toBeVisible({ timeout: 15000 });
    if (preparada) await expect(page.getByRole('heading', { name: 'Aplicação preparada — ainda não iniciada' })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('main tbody tr, main [data-testid="monitor-student-card"]'), `o Monitor mostra os ${linhas} alunos da aplicação`).toHaveCount(linhas, { timeout: 15000 });
}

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

/** Por regra, quantos nós têm a violação (cada nó conta, também os de linhas iguais). */
function medirViolacoes(resultado) {
    const medida = {};
    for (const violacao of resultado.violacoes) {
        medida[violacao.id] = Number.isInteger(violacao.nos) ? violacao.nos : violacao.alvos.length;
    }
    return medida;
}

/**
 * Compara a medida de uma tela, num tema e largura, com a dívida registrada.
 * `contrasteInformativo`: em outra plataforma que não a da dívida, contraste acima só avisa.
 * @returns {{ problemas: string[], avisos: string[] }} problemas reprovam; avisos só aparecem
 */
function compararComDivida(medida, divida = {}, { contrasteInformativo = false } = {}) {
    const problemas = [];
    const avisos = [];
    for (const [regra, quantos] of Object.entries(medida)) {
        const limite = Number(divida[regra]) || 0;
        const unidade = (n) => (regra === REGRA_ROLAGEM ? (n === 1 ? 'pedaço fora da tela' : 'pedaços fora da tela') : (n === 1 ? 'nó' : 'nós'));
        if (quantos > limite) {
            const texto = limite
                ? `${regra}: ${quantos} ${unidade(quantos)}, acima da dívida (${limite})`
                : `${regra}: ${quantos} ${unidade(quantos)} com uma regra que não estava na dívida`;
            // Fora da plataforma da dívida, as fontes mudam o contraste medido e a largura do
            // texto: contraste acima e rolagem lateral acima de uma dívida que já existia só
            // avisam (rolagem lateral numa tela que não tinha continua reprovando).
            if (contrasteInformativo && (regra === 'color-contrast' || (regra === REGRA_ROLAGEM && limite > 0))) avisos.push(`${texto} (só aviso: a dívida é de outra plataforma)`);
            else problemas.push(texto);
        } else if (quantos < limite) {
            avisos.push(`${regra}: ${quantos} ${unidade(quantos)}, abaixo da dívida (${limite})`);
        }
    }
    for (const [regra, limite] of Object.entries(divida)) {
        if (!(regra in medida) && Number(limite) > 0) avisos.push(`${regra}: nenhum ${regra === REGRA_ROLAGEM ? 'pedaço fora da tela' : 'nó'}, abaixo da dívida (${limite})`);
    }
    return { problemas, avisos };
}

// Problema que vem da dívida (o que ICLASS_ACESSIBILIDADE_PERMITIR_NOVAS aceita).
const ehSubidaDaDivida = (problema) => /(acima da dívida|não estava na dívida)/.test(problema.split('\n')[0]);

/**
 * Como a dívida é tratada nesta rodada, pelas variáveis de ambiente (nunca pelo -u do
 * Playwright, que é das imagens de referência).
 */
function modoDaDivida(ambiente = process.env) {
    const atualizar = ambiente.ICLASS_ACESSIBILIDADE_ATUALIZAR === '1';
    const permitirNovas = ambiente.ICLASS_ACESSIBILIDADE_PERMITIR_NOVAS === '1';
    if (permitirNovas && !atualizar) throw new Error('ICLASS_ACESSIBILIDADE_PERMITIR_NOVAS=1 só vale junto com ICLASS_ACESSIBILIDADE_ATUALIZAR=1.');
    return { atualizar, permitirNovas };
}

/**
 * Nova dívida de uma tela num tema e largura: a contagem que baixou é gravada; a que subiu só
 * com permitirNovas (e entra em `subiram`), senão fica a de antes.
 * @returns {{ divida: object, subiram: { regra: string, de: number, para: number }[] }}
 */
function apertarDivida(anterior = {}, medida = {}, { permitirNovas = false } = {}) {
    const divida = {};
    const subiram = [];
    for (const regra of new Set([...Object.keys(anterior), ...Object.keys(medida)])) {
        const antes = Number(anterior[regra]) || 0;
        const agora = Number(medida[regra]) || 0;
        let valor = agora;
        if (agora > antes) {
            if (permitirNovas) subiram.push({ regra, de: antes, para: agora });
            else valor = antes;
        }
        if (valor > 0) divida[regra] = valor;
    }
    return { divida: ordenar(divida), subiram };
}

function lerDivida() {
    if (!fs.existsSync(ARQUIVO_DIVIDA)) return { telas: {} };
    return JSON.parse(fs.readFileSync(ARQUIVO_DIVIDA, 'utf8'));
}

function ordenar(objeto) {
    return Object.fromEntries(Object.keys(objeto).sort().map((chave) => [chave, objeto[chave]]));
}

const MODO = modoDaDivida();
// ICLASS_ACESSIBILIDADE_ALVOS=<arquivo>: grava, uma linha JSON por tela e variante, os alvos
// de cada regra (para quem aperta a dívida ou investiga uma subida ver QUAIS nós contaram).
const ARQUIVO_ALVOS = process.env.ICLASS_ACESSIBILIDADE_ALVOS || null;

// Medidas desta rodada, uma por arquivo: o processo do Playwright que roda os testes troca
// de worker depois de uma falha, e o que estava só na memória se perderia. A pasta leva o
// número do processo que coordena a rodada (o mesmo para todos os workers dela).
const PASTA_MEDIDAS = path.join(RAIZ, 'test-results', `acessibilidade-divida-${process.ppid}`);

function guardarMedida(tela, medidas, versaoAxe) {
    fs.mkdirSync(PASTA_MEDIDAS, { recursive: true });
    const nome = `${Buffer.from(tela).toString('base64url')}.json`;
    fs.writeFileSync(path.join(PASTA_MEDIDAS, nome), JSON.stringify({ tela, medidas, versaoAxe }));
}

/**
 * Versão do axe que a dívida registra: a que mediu as telas desta rodada (se o axe mudou de
 * versão, a dívida regravada diz a nova); sem medida com versão, a que já estava no arquivo.
 * Medidas de versões diferentes na mesma rodada ficam todas, separadas por vírgula.
 */
function versaoAxeDaDivida(versoesMedidas, anterior) {
    const versoes = [...new Set(versoesMedidas.filter((versao) => typeof versao === 'string' && versao))].sort();
    return versoes.length ? versoes.join(', ') : (anterior || null);
}

function gravarDivida(telasValidas) {
    if (!fs.existsSync(PASTA_MEDIDAS)) return;
    const atual = lerDivida();
    if (atual.plataforma && atual.plataforma !== process.platform) {
        fs.rmSync(PASTA_MEDIDAS, { recursive: true, force: true });
        throw new Error(`acessibilidade-divida.json foi medida no ${atual.plataforma}; aqui é ${process.platform}. A dívida só é regravada na plataforma dela.`);
    }
    const telas = { ...(atual.telas || {}) };
    const subiram = [];
    const versoesMedidas = [];
    for (const nome of fs.readdirSync(PASTA_MEDIDAS)) {
        const { tela, medidas, versaoAxe } = JSON.parse(fs.readFileSync(path.join(PASTA_MEDIDAS, nome), 'utf8'));
        versoesMedidas.push(versaoAxe);
        const anterior = telas[tela] || {};
        telas[tela] = Object.fromEntries(VARIANTES.map((variante) => {
            const nova = apertarDivida(anterior[variante], medidas[variante], MODO);
            for (const { regra, de, para } of nova.subiram) subiram.push(`${tela}, ${variante}, ${regra}: de ${de} para ${para}`);
            return [variante, nova.divida];
        }));
    }
    for (const tela of Object.keys(telas)) {
        if (!telasValidas.has(tela)) {
            console.log(`[acessibilidade] dívida: ${tela} saiu do App.jsx e sai do arquivo`);
            delete telas[tela];
        }
    }
    for (const linha of subiram) console.log(`[acessibilidade] dívida SUBIU (ICLASS_ACESSIBILIDADE_PERMITIR_NOVAS=1): ${linha}`);
    const divida = {
        _leia: 'Dívida de acessibilidade por tela (fase 4, AG23; contrato K2 do G5), lida por test/e2e/acessibilidade-telas.spec.js. Para cada tela (a rota do App.jsx ou o cenário), em cada tema e largura, quantos nós têm cada regra do axe, medidos no servidor próprio da varredura (dados da semente) no Chromium da plataforma abaixo. O spec só reprova quando sobe. Só a trilha D e a integradora mexem, com ICLASS_ACESSIBILIDADE_ATUALIZAR=1 (aperta) e, para aceitar subida, ICLASS_ACESSIBILIDADE_PERMITIR_NOVAS=1; quem corrige não edita este arquivo.',
        axe: versaoAxeDaDivida(versoesMedidas, atual.axe),
        plataforma: process.platform,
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

// Encerra toda aplicação aberta que a semente tenha deixado: as telas do aluno ganhariam a
// faixa "Prova disponível". A prova é aberta de propósito só no cenário dela.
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

// A semente marca presença sem sessão para os quatro primeiros alunos, com o último sinal
// 0, 1, 2 e 3 minutos antes, e o servidor conta como online quem deu sinal nos últimos 90 s
// (backend/utils/studentSessions.js): o Bruno ficava online só nos primeiros 30 s depois da
// semente, e a Alice nos primeiros 90 s (depois, pela aba do portal). As telas medidas nesse
// começo (o Dashboard, ou o cenário do Monitor rodando sozinho) mudavam com o tempo que a
// rodada levou até elas (medido no AG23, ajuste 2: o Monitor da prova ativa com um selo
// "Online" a mais rodando sozinho). Antes de medir, espera essa presença vencer: online, só
// quem tem a aba aberta (a Alice).
async function esperarPresencaDaSementeVencer(request, headers) {
    await expect.poll(async () => (await lerJson(request, '/api/admin/students', headers))
        .filter((aluno) => aluno.isOnline && aluno.email !== ALUNO.email)
        .map((aluno) => aluno.email), {
        message: 'a presença que a semente grava sem sessão vence em até 90 s',
        timeout: 100000,
        intervals: [1000],
    }).toEqual([]);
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
    // A aplicação preparada da PROVA que a semente cria (a que o /monitor abre) e quantas
    // linhas o Monitor mostra para ela.
    const { applications = [] } = await lerJson(request, `/api/admin/exam-applications?${consulta}&view=summary`, headers);
    const daSemente = applications.find((item) => item.examKey === PROVA && item.status === 'prepared' && item.historyId === HISTORICO_DA_SEMENTE);
    const linhasDoMonitor = daSemente
        ? await lerJson(request, `/api/admin/monitor-status/${encodeURIComponent(TURMA)}/${encodeURIComponent(PROVA)}?courseId=${encodeURIComponent(CURSO)}&applicationId=${encodeURIComponent(daSemente.id)}`, headers)
        : null;
    const dados = {
        curso: CURSO,
        turma: TURMA,
        professor: PROFESSOR,
        aluno: aluno && aluno.id,
        alunosDaTurma: alunos.length,
        entrega: entrega && entrega.id,
        tarefa: tarefa && tarefa.id,
        escola: Array.isArray(escolas) && escolas[0] ? escolas[0].id : null,
        certificado: certificado && certificado.codigo,
        aplicacaoDaSemente: daSemente && daSemente.id,
        linhasDoMonitor: Array.isArray(linhasDoMonitor) ? linhasDoMonitor.length : null,
    };
    for (const [nome, valor] of Object.entries(dados)) expect(valor, `dado da demonstração "${nome}" para os parâmetros`).toBeTruthy();
    return dados;
}

// Contexto do navegador no servidor da varredura, com o relógio no mesmo instante do servidor
// (o relógio de mentira do Playwright, que anda sozinho a partir dele).
async function novoContexto(browser) {
    const contexto = await browser.newContext({ ...OPCOES_CONTEXTO, viewport: LARGO });
    await contexto.clock.install({ time: Date.now() + deslocamentoRelogio });
    return contexto;
}

async function entrarComoAdministrador(browser) {
    const contexto = await novoContexto(browser);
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

// `ficarNoPortal`: a aba do portal fica aberta (o aluno presente na sala). O portal avisa a
// presença a cada 15 s e o servidor considera o aluno online por 90 s depois do último aviso:
// com a aba fechada, as telas do professor que mostram quem está online (Monitor, ficha do
// aluno) mudavam conforme o tempo que a rodada levou até elas (medido no AG23, ajuste 1: o
// selo "Online" da Alice aparecia ou não). Com ela aberta, a Alice está sempre online.
async function entrarComoAluno(browser, { ficarNoPortal = false } = {}) {
    const contexto = await novoContexto(browser);
    const page = await contexto.newPage();
    await page.goto('/login');
    await page.getByLabel('E-mail').fill(ALUNO.email);
    await page.getByLabel('Senha').fill(ALUNO.password);
    await page.getByRole('button', { name: 'Entrar como aluno' }).click();
    await expect(page).toHaveURL(/\/aluno/, { timeout: 15000 });
    if (ficarNoPortal) {
        await expect(page.locator('main').first()).toBeVisible({ timeout: 15000 });
        portalDoAluno = page;
    } else {
        await page.close();
    }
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
    if (pronta) await pronta(page, dados);
}

/**
 * Quem rola de lado na tela: o documento e, nas cascas do painel e do aluno (onde quem rola é o
 * <main>), o <main> e cada ancestral dele com rolagem própria (overflow-x diferente de
 * visible). Uma caixa de dentro do <main> que rola de lado de propósito (Table, abas, bloco de
 * código, tabela-rolagem) não conta: o resto da página continua no lugar.
 * Para cada um, `pedacos` é quantos elementos (os mais de dentro) passam da borda direita,
 * sem contar o que está dentro de uma caixa que rola por dentro: a medida que vai à dívida
 * (a largura em px muda com o texto, por exemplo a hora no nome de uma aplicação).
 * @returns {Promise<{ onde: string, rolagem: number, largura: number, pedacos: number, exemplos: string[] }[]>}
 */
async function rolagemLateral(page) {
    return page.evaluate(() => {
        const descrever = (elemento) => {
            const classes = typeof elemento.className === 'string' ? elemento.className.trim().split(/\s+/).filter(Boolean).slice(0, 4) : [];
            const texto = (elemento.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
            return `<${elemento.tagName.toLowerCase()}${elemento.id ? ` id="${elemento.id}"` : ''}${classes.length ? ` class="${classes.join(' ')}"` : ''}>${texto ? ` "${texto}"` : ''}`;
        };
        const pedacosFora = (raiz, borda) => {
            const fora = [];
            for (const elemento of raiz.querySelectorAll('*')) {
                const caixa = elemento.getBoundingClientRect();
                if (!(caixa.width > 0 && caixa.right > borda + 1)) continue;
                let dentroDeCaixaQueRola = false;
                for (let pai = elemento.parentElement; pai && pai !== raiz; pai = pai.parentElement) {
                    if (getComputedStyle(pai).overflowX !== 'visible') { dentroDeCaixaQueRola = true; break; }
                }
                if (!dentroDeCaixaQueRola) fora.push(elemento);
            }
            // Só os mais de dentro: um bloco que passa da borda porque um filho passa conta uma vez.
            return fora.filter((elemento) => !fora.some((outro) => outro !== elemento && elemento.contains(outro)));
        };
        const achados = [];
        const anotar = (onde, raiz, rolagem, largura, borda) => {
            const pedacos = pedacosFora(raiz, borda);
            achados.push({ onde, rolagem, largura, pedacos: pedacos.length, exemplos: pedacos.slice(0, 3).map(descrever) });
        };
        const documento = document.scrollingElement || document.documentElement;
        if (documento.scrollWidth > documento.clientWidth + 1) anotar('o documento', document.body, documento.scrollWidth, documento.clientWidth, documento.clientWidth);
        const vistos = new Set();
        for (const principal of document.querySelectorAll('main')) {
            for (let elemento = principal; elemento && elemento !== document.body && elemento !== document.documentElement; elemento = elemento.parentElement) {
                if (vistos.has(elemento)) break;
                vistos.add(elemento);
                if (getComputedStyle(elemento).overflowX === 'visible') continue;
                if (elemento.scrollWidth > elemento.clientWidth + 1) {
                    const borda = elemento.getBoundingClientRect().left + elemento.clientLeft + elemento.clientWidth;
                    anotar(descrever(elemento).replace(/ ".*$/, ''), elemento, elemento.scrollWidth, elemento.clientWidth, borda);
                }
            }
        }
        return achados;
    });
}

// "Regra" da dívida para a rolagem lateral a 375 px: quantos pedaços de conteúdo passam da
// borda da tela (no mínimo 1 por rolador que rola de lado).
const REGRA_ROLAGEM = 'rolagem-lateral';

function medirRolagem(achados) {
    return achados.reduce((total, achado) => total + Math.max(1, achado.pedacos), 0);
}

function descreverRolagem(achados) {
    return achados.map(({ onde, rolagem, largura, pedacos, exemplos }) => `  ${onde} tem ${rolagem} px de conteúdo em ${largura} px; ${pedacos} ${pedacos === 1 ? 'pedaço passa' : 'pedaços passam'} da borda: ${exemplos.join(' | ')}`).join('\n');
}

/**
 * Mede uma tela nas três variantes. `reabrir(page)` leva a página de novo à tela (depois de
 * trocar a largura); sem ele, a largura muda com a tela aberta.
 * @returns {{ problemas: string[], avisos: string[], medidas: object, versaoAxe: string }}
 */
async function medirTela(page, nome, { reabrir = null, divida = {}, contrasteInformativo = false } = {}) {
    const problemas = [];
    const avisos = [];
    const medidas = {};
    let versaoAxe = null;
    const conferir = (variante, resultado, achados = []) => {
        versaoAxe = resultado.versaoAxe;
        const medida = medirViolacoes(resultado);
        if (achados.length) medida[REGRA_ROLAGEM] = medirRolagem(achados);
        if (ARQUIVO_ALVOS) {
            const alvos = Object.fromEntries(resultado.violacoes.map((violacao) => [violacao.id, violacao.alvos]));
            if (achados.length) alvos[REGRA_ROLAGEM] = achados.flatMap((achado) => achado.exemplos);
            fs.appendFileSync(ARQUIVO_ALVOS, `${JSON.stringify({ tela: nome, variante, alvos })}\n`);
        }
        medidas[variante] = medida;
        const comparacao = compararComDivida(medida, divida[variante], { contrasteInformativo });
        for (const problema of comparacao.problemas) {
            const detalhe = problema.startsWith(`${REGRA_ROLAGEM}:`)
                ? `a página rola para o lado ou corta o conteúdo a 375 px:\n${descreverRolagem(achados)}`
                : descreverResultado(resultado);
            problemas.push(`${variante}: ${problema}\n${detalhe}`);
        }
        for (const aviso of comparacao.avisos) avisos.push(`${variante}: ${aviso}`);
        if (resultado.contraste.medidos > 0 && resultado.contraste.fracaoIncompleta > LIMITE_INCOMPLETO_CONTRASTE) {
            const texto = `${variante}: falso verde, o axe não conseguiu medir o contraste em mais de ${LIMITE_INCOMPLETO_CONTRASTE * 100}% dos nós`;
            if (contrasteInformativo) avisos.push(`${texto} (só aviso fora da plataforma da dívida)`);
            else problemas.push(`${texto}\n${descreverResultado(resultado)}`);
        }
    };
    await page.setViewportSize(LARGO);
    if (reabrir) await reabrir(page);
    const [claro, escuro] = await auditarTemas(page, `${nome} a 1280 px`);
    conferir('claro 1280', claro);
    conferir('escuro 1280', escuro);
    await page.setViewportSize(ESTREITO);
    if (reabrir) await reabrir(page);
    const estreito = await auditarTela(page, `${nome} a 375 px`, { tema: 'claro' });
    conferir('claro 375', estreito, await rolagemLateral(page));
    return { problemas, avisos, medidas, versaoAxe };
}

// Na falha, a captura automática do Playwright (test-failed-N.png) e o error-context pegam as
// páginas de todos os contextos, e a primeira é a aba do portal da aluna que fica aberta
// durante a varredura: a tela que falhou vai anexada com o nome dela (imagem e árvore de
// acessibilidade), para o diagnóstico não depender de achar a captura certa.
async function anexarTelaQueFalhou(testInfo, nome, page) {
    if (!page || page.isClosed()) return;
    try {
        await testInfo.attach(`tela que falhou: ${nome}.png`, { body: await page.screenshot(), contentType: 'image/png' });
        await testInfo.attach(`tela que falhou: ${nome} (acessibilidade).txt`, { body: `${page.url()}\n\n${await page.locator('body').ariaSnapshot({ timeout: 5000 })}`, contentType: 'text/plain' });
    } catch {
        // Página fechada ou travada: fica a captura automática.
    }
}

function relatar(tela, { problemas, avisos, medidas, versaoAxe }) {
    for (const aviso of avisos) console.log(`[acessibilidade] ${tela}: ${aviso}`);
    if (MODO.atualizar) guardarMedida(tela, medidas, versaoAxe);
    if (MODO.permitirNovas) {
        // A subida é aceita e gravada no fim (gravarDivida lista cada uma); falso verde e
        // tela que não abre continuam reprovando.
        for (const problema of problemas.filter(ehSubidaDaDivida)) console.log(`[acessibilidade] ${tela}: a dívida vai subir: ${problema.split('\n')[0]}`);
        problemas = problemas.filter((problema) => !ehSubidaDaDivida(problema));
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
let contrasteInformativo = false;
let servidor = null;
let pastaServidor = null;
let api = null;
let deslocamentoRelogio = 0;
let portalDoAluno = null;
// Opções dos contextos do navegador: o endereço do servidor próprio e o idioma e o fuso do
// projeto (o browser.newContext não herda o "use" da configuração).
const OPCOES_CONTEXTO = {};

test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(180000);
    pastaServidor = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-e2e-acessibilidade-'));
    deslocamentoRelogio = INSTANTE_FIXO - Date.now();
    servidor = proc.launch(SERVIDOR_FILHO, {
        dataDir: path.join(pastaServidor, 'data'),
        port: await proc.freePort(),
        env: { TEST_MODE: '1', ICLASS_TEST_BUILD: 'real', ICLASS_VERIFY_SAVES: '1', ICLASS_RELOGIO_DESLOCAMENTO_MS: String(deslocamentoRelogio) },
    });
    await proc.waitForHealth(servidor.base, { exited: servidor.exited, timeoutMs: 90000 });
    const { locale = 'pt-BR', timezoneId = 'America/Sao_Paulo' } = testInfo.project.use || {};
    Object.assign(OPCOES_CONTEXTO, { baseURL: servidor.base, locale, timezoneId });
    api = await clienteHttp.newContext({ baseURL: servidor.base });
    expect((await api.post('/api/test/seed')).ok(), 'semente da demonstração').toBe(true);
    const { today } = await lerJson(api, '/api/settings/public');
    expect(today, 'o "hoje" do servidor da varredura é o do instante fixo').toBe('2026-11-25');
    const headers = await sessaoAdmin(api);
    await encerrarAplicacoesAbertas(api, headers);
    dados = await buscarDados(api, headers);
    const arquivo = lerDivida();
    divida = arquivo.telas || {};
    contrasteInformativo = !!arquivo.plataforma && arquivo.plataforma !== process.platform;
    if (contrasteInformativo) console.log(`[acessibilidade] a dívida foi medida no ${arquivo.plataforma}; aqui (${process.platform}) o contraste só avisa.`);
    contextos = {
        admin: await entrarComoAdministrador(browser),
        aluno: await entrarComoAluno(browser, { ficarNoPortal: true }),
        publica: await novoContexto(browser),
    };
    await esperarPresencaDaSementeVencer(api, headers);
});

test.afterAll(async () => {
    if (contextos) for (const contexto of Object.values(contextos)) await contexto.close().catch(() => {});
    if (api) await api.dispose().catch(() => {});
    if (servidor) {
        servidor.child.kill('SIGTERM');
        await servidor.exited;
        // Verificador de gravação parcial (H1), como no servidor da e2e.
        expect(servidor.output(), 'log do servidor da varredura').not.toContain('[VERIFICAÇÃO DE GRAVAÇÃO]');
    }
    if (pastaServidor) fs.rmSync(pastaServidor, { recursive: true, force: true });
    if (MODO.atualizar) gravarDivida(TELAS_VALIDAS);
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

test('[UC-ACESSIBILIDADE-002] dívida: conta cada nó; regra nova ou contagem acima reprova, abaixo só avisa; só as variáveis de ambiente mexem no arquivo', () => {
    expect(compararComDivida({ 'color-contrast': 3 }, { 'color-contrast': 3 })).toEqual({ problemas: [], avisos: [] });
    expect(compararComDivida({ 'color-contrast': 4 }, { 'color-contrast': 3 }).problemas).toEqual(['color-contrast: 4 nós, acima da dívida (3)']);
    expect(compararComDivida({ 'button-name': 1 }, { 'color-contrast': 3 })).toEqual({
        problemas: ['button-name: 1 nó com uma regra que não estava na dívida'],
        avisos: ['color-contrast: nenhum nó, abaixo da dívida (3)'],
    });
    expect(compararComDivida({ 'color-contrast': 2 }, { 'color-contrast': 3 })).toEqual({
        problemas: [],
        avisos: ['color-contrast: 2 nós, abaixo da dívida (3)'],
    });
    // Tela sem dívida registrada: qualquer violação reprova.
    expect(compararComDivida({ label: 1 }, undefined).problemas).toHaveLength(1);
    // Fora da plataforma da dívida, só o contraste vira aviso.
    const informativo = compararComDivida({ 'color-contrast': 9, 'button-name': 2 }, { 'color-contrast': 3, 'button-name': 1 }, { contrasteInformativo: true });
    expect(informativo.problemas).toEqual(['button-name: 2 nós, acima da dívida (1)']);
    expect(informativo.avisos).toEqual(['color-contrast: 9 nós, acima da dívida (3) (só aviso: a dívida é de outra plataforma)']);
    // Rolagem lateral a 375 px: conta como uma regra da dívida (pedaços fora da tela).
    expect(compararComDivida({ [REGRA_ROLAGEM]: 1 }, {}).problemas).toEqual(['rolagem-lateral: 1 pedaço fora da tela com uma regra que não estava na dívida']);
    expect(compararComDivida({ [REGRA_ROLAGEM]: 3 }, { [REGRA_ROLAGEM]: 2 }).problemas).toEqual(['rolagem-lateral: 3 pedaços fora da tela, acima da dívida (2)']);
    expect(compararComDivida({ [REGRA_ROLAGEM]: 1 }, {}, { contrasteInformativo: true }).problemas).toHaveLength(1);
    expect(compararComDivida({ [REGRA_ROLAGEM]: 3 }, { [REGRA_ROLAGEM]: 2 }, { contrasteInformativo: true }).problemas).toEqual([]);
    expect(medirRolagem([{ pedacos: 0 }, { pedacos: 4 }])).toBe(5);

    // Cada nó conta: as linhas de uma tabela, uma coluna nova (td:nth-child(5)) com o mesmo
    // selo, os rádios "Atrasado", "Falta" e "Justificado" de cada aluno. Antes a dívida
    // juntava alvos parecidos e uma coluna inteira nova com contraste ruim passava.
    const alvos = [
        'tr:nth-child(1) > td:nth-child(4) > .text-subtle',
        'tr:nth-child(2) > td:nth-child(4) > .text-subtle',
        'tr:nth-child(1) > td:nth-child(5) > .text-subtle',
        'tr:nth-child(2) > td:nth-child(5) > .text-subtle',
        'input[aria-label="Atrasado: Alice"]',
        'input[aria-label="Falta: Alice"]',
        'input[aria-label="Justificado: Alice"]',
    ];
    expect(medirViolacoes({ violacoes: [{ id: 'color-contrast', nos: 7, alvos }, { id: 'button-name', alvos: alvos.slice(0, 2) }] }))
        .toEqual({ 'color-contrast': 7, 'button-name': 2 });
    expect(compararComDivida(medirViolacoes({ violacoes: [{ id: 'color-contrast', nos: 4, alvos: alvos.slice(0, 4) }] }), { 'color-contrast': 2 }).problemas)
        .toEqual(['color-contrast: 4 nós, acima da dívida (2)']);

    // Atualizar: aperta o que baixou; o que subiu não entra sem PERMITIR_NOVAS, e com ela
    // entra listado.
    expect(apertarDivida({ 'color-contrast': 5, label: 1 }, { 'color-contrast': 3 })).toEqual({ divida: { 'color-contrast': 3 }, subiram: [] });
    expect(apertarDivida({ 'color-contrast': 5 }, { 'color-contrast': 7, 'button-name': 1 })).toEqual({ divida: { 'color-contrast': 5 }, subiram: [] });
    expect(apertarDivida({ 'color-contrast': 5 }, { 'color-contrast': 7, 'button-name': 1 }, { permitirNovas: true })).toEqual({
        divida: { 'button-name': 1, 'color-contrast': 7 },
        subiram: [{ regra: 'color-contrast', de: 5, para: 7 }, { regra: 'button-name', de: 0, para: 1 }],
    });
    expect(modoDaDivida({})).toEqual({ atualizar: false, permitirNovas: false });
    expect(modoDaDivida({ ICLASS_ACESSIBILIDADE_ATUALIZAR: '1' })).toEqual({ atualizar: true, permitirNovas: false });
    expect(modoDaDivida({ ICLASS_ACESSIBILIDADE_ATUALIZAR: '1', ICLASS_ACESSIBILIDADE_PERMITIR_NOVAS: '1' })).toEqual({ atualizar: true, permitirNovas: true });
    expect(() => modoDaDivida({ ICLASS_ACESSIBILIDADE_PERMITIR_NOVAS: '1' })).toThrow(/só vale junto/);
    // O -u (--update-snapshots) da suíte inteira, que regrava as imagens, não mexe na dívida:
    // o modo vem só das variáveis de ambiente, e nenhuma função que decide ou grava a dívida
    // lê a opção do Playwright (se alguém ligar o -u nelas, este teste reprova).
    expect(MODO).toEqual(modoDaDivida(process.env));
    for (const funcao of [modoDaDivida, apertarDivida, guardarMedida, gravarDivida, relatar]) {
        expect(String(funcao), `${funcao.name} não lê o --update-snapshots`).not.toMatch(/updateSnapshots|update-snapshots/);
    }
    // A versão do axe na dívida é a que mediu (o axe mudou de versão: a dívida regravada diz a
    // nova), e sem medida fica a anterior.
    expect(versaoAxeDaDivida(['4.12.1', '4.12.1'], '4.10.0')).toBe('4.12.1');
    expect(versaoAxeDaDivida([undefined], '4.10.0')).toBe('4.10.0');
    expect(versaoAxeDaDivida([], null)).toBe(null);
    expect(versaoAxeDaDivida(['4.12.1', '4.11.0'], '4.10.0')).toBe('4.11.0, 4.12.1');

    // O /monitor abre sempre a aplicação preparada da semente (a FUTEC_5): as aplicações que
    // a semente cria no mesmo milissegundo vêm, do servidor, numa ordem que muda de uma semente
    // para outra.
    const criadas = [
        { id: 'app_seed_ircom2_segunda', createdAt: '2026-11-25T13:00:00.001Z' },
        { id: 'app_seed_fecop4_agendada', createdAt: '2026-11-25T13:00:00.001Z' },
        { id: 'app_futec', createdAt: '2026-11-25T13:00:00.000Z' },
        { id: 'app_antiga', createdAt: '2026-10-01T13:00:00.000Z' },
    ];
    for (const ordem of [criadas, [...criadas].reverse(), [criadas[1], criadas[3], criadas[0], criadas[2]]]) {
        expect(ordenarAplicacoesDoMonitor(ordem, 'app_futec').map((item) => item.id))
            .toEqual(['app_futec', 'app_seed_fecop4_agendada', 'app_seed_ircom2_segunda', 'app_antiga']);
    }

    const arquivo = lerDivida();
    if (!MODO.permitirNovas) {
        expect(Object.keys(arquivo.telas || {}).length, 'acessibilidade-divida.json com as telas').toBeGreaterThan(0);
        expect(arquivo.plataforma, 'acessibilidade-divida.json diz em que plataforma foi medida').toBeTruthy();
    }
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
                contrasteInformativo,
            });
            relatar(rota.caminho, medida);
        } catch (erro) {
            await anexarTelaQueFalhou(testInfo, rota.caminho, page);
            throw erro;
        } finally {
            await page.close();
        }
    });
}

// As duas conferências que antes davam falso verde, provadas numa tela de verdade: uma coluna
// nova com contraste ruim sobe a contagem (cada nó conta) e, a 375 px, o conteúdo mais largo
// que o <main> da casca reprova mesmo com o documento sem rolagem.
test('[UC-ACESSIBILIDADE-002] /diretorio: uma coluna nova com contraste ruim sobe a dívida; a 375 px, conteúdo largo no <main> da casca reprova', async () => {
    test.setTimeout(150000);
    const page = await contextos.admin.newPage();
    try {
        await page.setViewportSize(LARGO);
        await abrir(page, '/diretorio');
        const linhas = page.locator('main table tbody tr');
        await expect(linhas.first()).toBeVisible({ timeout: 15000 });
        const antes = medirViolacoes(await auditarTela(page, '/diretorio antes da coluna nova', { tema: 'claro' }));
        const quantas = await page.evaluate(() => {
            const corpo = [...document.querySelectorAll('main table tbody tr')];
            for (const linha of corpo) {
                const celula = document.createElement('td');
                celula.setAttribute('data-varredura', 'coluna-nova');
                celula.innerHTML = '<span style="color:#c8c8c8;background:#ffffff">Selo de teste</span>';
                linha.appendChild(celula);
            }
            return corpo.length;
        });
        expect(quantas).toBeGreaterThan(1);
        const depois = medirViolacoes(await auditarTela(page, '/diretorio com a coluna nova', { tema: 'claro' }));
        expect(depois['color-contrast'] || 0, 'cada célula da coluna nova conta um nó').toBe((antes['color-contrast'] || 0) + quantas);
        const reprovou = compararComDivida(depois, antes).problemas;
        expect(reprovou, 'a dívida medida antes da coluna reprova a tela com a coluna').toHaveLength(1);
        expect(reprovou[0]).toMatch(/^color-contrast: \d+ nós/);

        await page.setViewportSize(ESTREITO);
        await abrir(page, '/diretorio');
        expect(await rolagemLateral(page), '/diretorio a 375 px sem nada largo').toEqual([]);
        expect(await page.evaluate(() => {
            const largo = document.createElement('div');
            largo.setAttribute('data-varredura', 'largo');
            largo.style.width = '700px';
            largo.style.height = '10px';
            document.querySelector('main').appendChild(largo);
            const raiz = document.scrollingElement;
            return raiz.scrollWidth <= raiz.clientWidth + 1;
        }), 'o documento não rola: quem rola é o <main>').toBe(true);
        const achados = await rolagemLateral(page);
        expect(achados.map((achado) => achado.onde)).toEqual([expect.stringMatching(/^<main /)]);
        expect(achados[0].rolagem).toBeGreaterThan(700);
        expect(achados[0].pedacos).toBe(1);
        expect(achados[0].exemplos[0]).toMatch(/^<div/);
        expect(compararComDivida({ [REGRA_ROLAGEM]: medirRolagem(achados) }, {}).problemas).toHaveLength(1);
    } finally {
        await page.close();
    }
});

// Prova do aluno em andamento e o Monitor com a aplicação aberta: uma aplicação por
// tentativa da prova da demonstração, aberta só aqui e encerrada no fim.
async function abrirAplicacao(request, headers) {
    const { applications = [] } = await lerJson(request, '/api/admin/exam-applications', headers);
    const semente = applications.find((item) => item.historyId === HISTORICO_DA_SEMENTE);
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

test('[UC-ACESSIBILIDADE-002] prova ativa do aluno e Monitor com a aplicação aberta: axe nos temas claro e escuro a 1280 px e claro a 375 px', async ({ browser }, testInfo) => {
    test.setTimeout(240000);
    const headers = await sessaoAdmin(api);
    const aplicacao = await abrirAplicacao(api, headers);
    // A prova num contexto próprio: entrar na prova marca a aba como a da prova, e o portal do
    // aluno dos outros testes não pode ser "outro aparelho" dela (a aba do portal que ficou
    // aberta fecha antes; na prova, a sincronização mantém a Alice online).
    if (portalDoAluno) {
        await portalDoAluno.close().catch(() => {});
        portalDoAluno = null;
    }
    const contextoProva = await entrarComoAluno(browser);
    const monitor = await contextos.admin.newPage();
    let prova = null;
    try {
        prova = await contextoProva.newPage();
        await prova.goto(`/aluno/prova/${PROVA}?applicationId=${encodeURIComponent(aplicacao)}`);
        await prova.getByLabel('Li as instruções e estou pronto para iniciar esta tentativa.').check();
        await prova.getByRole('button', { name: 'Iniciar prova' }).click();
        await expect(prova.getByRole('button', { name: 'Enviar', exact: true })).toBeVisible({ timeout: 15000 });
        // Sem reabrir: recarregar a prova no meio da tentativa é outro caso (retomada). A
        // largura muda com a prova aberta (a tela se ajusta sozinha).
        const medidaProva = await medirTela(prova, CENARIO_PROVA, { divida: divida[CENARIO_PROVA], contrasteInformativo });
        await expect(prova.getByRole('button', { name: 'Enviar', exact: true }), 'a prova continua em andamento depois da auditoria').toBeVisible();

        const linhasDaAplicacao = await lerJson(api, `/api/admin/monitor-status/${encodeURIComponent(TURMA)}/${encodeURIComponent(PROVA)}?courseId=${encodeURIComponent(CURSO)}&applicationId=${encodeURIComponent(aplicacao)}`, headers);
        const abrirMonitor = async (p) => {
            await abrir(p, `/monitor?applicationId=${encodeURIComponent(aplicacao)}`);
            await expect(p.getByText(/Alice Aluna/).first(), 'o Monitor mostra a aluna fazendo a prova').toBeVisible({ timeout: 15000 });
            await monitorComAplicacao(p, { examKey: PROVA, applicationId: aplicacao, linhas: linhasDaAplicacao.length });
        };
        const medidaMonitor = await medirTela(monitor, CENARIO_MONITOR, { reabrir: abrirMonitor, divida: divida[CENARIO_MONITOR], contrasteInformativo });

        let falha = null;
        for (const [tela, medida] of [[CENARIO_PROVA, medidaProva], [CENARIO_MONITOR, medidaMonitor]]) {
            try { relatar(tela, medida); } catch (erro) { falha = falha || erro; }
        }
        if (falha) throw falha;
    } catch (erro) {
        await anexarTelaQueFalhou(testInfo, CENARIO_PROVA, prova);
        await anexarTelaQueFalhou(testInfo, CENARIO_MONITOR, monitor);
        throw erro;
    } finally {
        await monitor.close().catch(() => {});
        await contextoProva.close().catch(() => {});
        await api.post(`/api/admin/exam-applications/${encodeURIComponent(aplicacao)}/control`, {
            headers,
            data: { action: 'finish', inProgressPolicy: 'discard' },
        });
    }
});
